import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { expectedStageSlug, type Curriculum, type Lesson } from '@mll/curriculum';
import { triage, type Exemptions } from '@mll/curriculum/exemptions';
import {
  CliError,
  isPassed,
  judge,
  lessonDirOf,
  locateLesson,
  runSmoke,
  withoutMavenIdentity,
  type CaseResult,
  type JudgeOutcome,
  type LessonLocation,
  type SmokeResult,
  type Unchecked,
} from '@mll/lesson-cli';
import { measureLesson } from '../../check-content/src/lesson-metrics.ts';
import { checkJudgeStrength, type RuleResult } from './strength.ts';

export type Verdict =
  | {
      ok: true;
      summary: string;
      /** 豁免清单里的课没达标：打印出来，不算失败 */ warnings?: string[];
      /** 这台电脑做不了某项检查（如竞态检测）：打印出来，不算失败 */ reminders?: string[];
    }
  | { ok: false; summary: string; details: string[] };

export interface Check {
  label: string;
  verdict: Verdict;
}

export interface LessonReport {
  lesson: Lesson;
  checks: Check[];
  /** 这节课判题用了多久（毫秒）；checkLessons 填写 */
  durationMs?: number;
  /** 参考答案判一次用了多久（毫秒） */
  solutionMs?: number;
}

export interface Shard {
  /** 第几片，从 1 开始 */
  index: number;
  total: number;
}

/**
 * 解析 --shard 的写法「第几片/总片数」，如 2/3；写错时返回 undefined。
 */
export function parseShard(text: string): Shard | undefined {
  const match = /^(\d+)\/(\d+)$/.exec(text.trim());
  if (match === null) return undefined;
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (total < 1 || index < 1 || index > total) return undefined;
  return { index, total };
}

/**
 * 按总表顺序轮流分片：第 i 节（从 0 数）归第 i % total + 1 片。
 * 各片的课程数最多差 1；同一组课程、同样的片数，每次分法相同；新上线的课自动落进某一片；
 * 所有片合起来恰好是全部课程，不重不漏。轮流分而不是按段切，相邻（同一阶段、耗时相近）的课会分散到各片。
 */
export function shardLessons<T>(lessons: readonly T[], shard: Shard | undefined): T[] {
  if (shard === undefined) return [...lessons];
  return lessons.filter((_, position) => position % shard.total === shard.index - 1);
}

/**
 * 检查分两档，合起来恰好是 full，每一项只属于一档：
 * - base：起始代码、参考答案、用例名、分步快照、快照文件、空实现；
 * - strength：错误实现、其他正确写法、演示冒烟、判题自检，以及豁免清单本身的核对。
 * 错误实现和其他正确写法每份都要单独判一次，比 base 慢得多，所以 CI 上只有 base 挡发布。
 */
export const LEVELS = ['base', 'strength', 'full'] as const;
export type Level = (typeof LEVELS)[number];

/** 解析 --level 的取值；不认识时返回 undefined */
export function parseLevel(text: string): Level | undefined {
  return LEVELS.find((level) => level === text.trim());
}

export type Judge = (location: LessonLocation, targetDir: string) => Promise<JudgeOutcome>;

function describeOutcome(outcome: JudgeOutcome): string {
  switch (outcome.kind) {
    case 'completed': {
      const passed = outcome.results.filter((result) => result.passed).length;
      return `${outcome.results.length} 条要求中 ${passed} 条满足`;
    }
    case 'timeout':
      return `超过 ${Math.round(outcome.timeoutMs / 1000)} 秒没有结束`;
    case 'no-report':
      return `没能跑完：${outcome.reason}`;
    case 'spawn-error':
      return `无法启动 ${outcome.command}：${outcome.reason}`;
  }
}

function outputTail(outcome: JudgeOutcome): string[] {
  return 'output' in outcome ? lastLines(outcome.output, 30) : [];
}

function lastLines(output: string, count: number): string[] {
  return output.trimEnd().split('\n').slice(-count);
}

function fail(summary: string, details: string[] = []): Verdict {
  return { ok: false, summary, details };
}

/**
 * 起始代码必须「判题跑完、且有要求没满足」：超时或跑不起来说明判题本身有问题，不能算作不通过。
 */
export function judgeStarter(outcome: JudgeOutcome): Verdict {
  const summary = describeOutcome(outcome);
  if (outcome.kind !== 'completed') {
    return fail(`判题没能正常完成（${summary}）`, outputTail(outcome));
  }
  // 没有跑到不等于没满足：只有编译没过、或者真的跑到了才算
  const failing = outcome.results.filter((result) => !result.passed);
  if (failing.length > 0 && failing.every((result) => result.skipped === true)) {
    return fail(`结果不可信：没满足的要求都没有跑到（${summary}）`, failing.map(describeFailure));
  }
  // 必须有要求真的没满足：全部满足、只是测试命令以非 0 退出，说明判题测试没有起作用
  if (!outcome.results.some((result) => !result.passed)) {
    return fail(`所有要求都满足了（${summary}），判题测试没有起作用`);
  }
  return { ok: true, summary: `不通过，符合预期（${summary}）` };
}

const describeFailure = (result: CaseResult): string =>
  `✗ ${result.name}${result.skipped === true ? '（没有跑到）' : ''}：${[
    result.message,
    result.actual,
  ]
    .filter((part) => part !== undefined)
    .join('；')
    .replaceAll('\n', ' ')}`;

const uncheckedOf = (outcome: JudgeOutcome): Unchecked | undefined =>
  outcome.kind === 'completed' ? outcome.unchecked : undefined;

/** requireEveryCheck：课程声明的检查这台机器做不了时算失败。CI 上用，免得竞态检测悄悄不跑 */
export function judgeSolution(
  outcome: JudgeOutcome,
  { requireEveryCheck = false }: { requireEveryCheck?: boolean } = {},
): Verdict {
  const summary = describeOutcome(outcome);
  const unchecked = uncheckedOf(outcome);
  if (unchecked !== undefined && isPassed(outcome)) {
    return requireEveryCheck
      ? fail(`没有做${unchecked.what}，CI 上必须真的做（${summary}）`, [unchecked.reason])
      : {
          ok: true,
          summary: `除${unchecked.what}外通过（${summary}）`,
          reminders: [`没有做${unchecked.what}：${unchecked.reason}`],
        };
  }
  if (outcome.kind === 'completed' && outcome.lingered === true) {
    // 学习者判题时按报告算；参考答案是教材，留下没关掉的线程、连接或定时器要算失败
    return fail(
      `用例都跑完了，但进程到总时长还没退出（${summary}）：参考答案里可能留下了没关掉的线程、连接或定时器`,
    );
  }
  if (isPassed(outcome)) return { ok: true, summary: `通过（${summary}）` };
  const failed =
    outcome.kind === 'completed'
      ? outcome.results.filter((result) => !result.passed).map(describeFailure)
      : outputTail(outcome);
  return fail(`没有通过（${summary}）`, failed);
}

/**
 * 有的错误实现、分步条数要靠那项检查才分得出来。这台电脑做不了它时，没分出来的只提醒：
 * 是不是判题本身的问题，以做得了的机器（CI）为准。
 */
export function uncheckedOnly(verdict: Verdict, unchecked: Unchecked | undefined): Verdict {
  if (verdict.ok || unchecked === undefined) return verdict;
  return {
    ok: true,
    summary: `${verdict.summary}，没有做${unchecked.what}，只提醒`,
    reminders: verdict.details,
  };
}

function passedNames(outcome: JudgeOutcome): Set<string> | undefined {
  if (outcome.kind !== 'completed') return undefined;
  return new Set(outcome.results.filter((result) => result.passed).map((result) => result.name));
}

function duplicateNames(outcome: JudgeOutcome): string[] {
  if (outcome.kind !== 'completed') return [];
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const { name } of outcome.results) (seen.has(name) ? duplicated : seen).add(name);
  return [...duplicated];
}

function allNames(outcome: JudgeOutcome): Set<string> | undefined {
  if (outcome.kind !== 'completed') return undefined;
  return new Set(outcome.results.map((result) => result.name));
}

/**
 * 起始代码、各步快照、参考答案跑出的用例名必须一致：
 * 起始代码因为导入失败、测试收集出错而「不通过」时，用例名会对不上，不能算作符合预期。
 */
export function compareCaseNames(
  named: readonly { label: string; outcome: JudgeOutcome }[],
  reference: JudgeOutcome,
): Verdict {
  const expected = allNames(reference);
  if (expected === undefined) return fail('参考答案的判题没能跑完，无法比较用例');
  // 用例名必须唯一：同名用例里有一条被改坏、少收集一条，按名字比较都查不出来
  const duplicated = [{ label: '参考答案', outcome: reference }, ...named].flatMap(
    ({ label, outcome }) =>
      duplicateNames(outcome).map((name) => `${label}里有重名的用例：${name}`),
  );
  if (duplicated.length > 0) return fail('判题用例名重复', duplicated);
  const details: string[] = [];
  for (const { label, outcome } of named) {
    const actual = allNames(outcome);
    if (actual === undefined) continue; // 没跑完的已经在各自那一项报过
    const missing = [...expected].filter((name) => !actual.has(name));
    const extra = [...actual].filter((name) => !expected.has(name));
    if (missing.length > 0) details.push(`${label}缺少的用例：${missing.join('；')}`);
    if (extra.length > 0) details.push(`${label}多出的用例：${extra.join('；')}`);
  }
  return details.length === 0
    ? { ok: true, summary: `与参考答案一致（${expected.size} 条）` }
    : fail('与参考答案不一致，可能是测试没能正常加载', details);
}

/**
 * 条数对不上时，说清是哪几条。lesson.json 只声明条数，所以拿前一步和后一步作参照：
 * 少了，列出没满足的要求和各自的说明，前一步已经满足的单独标出；多了，列出比前一步新满足的要求。
 */
function explainCountMismatch(
  step: StepOutcome,
  passed: ReadonlySet<string>,
  before: { label: string; passed: ReadonlySet<string> | undefined },
): string[] {
  if (step.outcome.kind !== 'completed') return [];
  if (passed.size > step.declared) {
    const gained = [...passed].filter((name) => before.passed?.has(name) !== true);
    return [
      `  多了 ${passed.size - step.declared} 条，在这些新满足的要求里（${before.label} 还没满足）：`,
      ...gained.map((name) => `    ✓ ${name}`),
    ];
  }
  const lines = [`  少了 ${step.declared - passed.size} 条，在这些没满足的要求里：`];
  for (const result of step.outcome.results.filter((item) => !item.passed)) {
    const regressed =
      before.passed?.has(result.name) === true ? `（${before.label} 已经满足）` : '';
    lines.push(`    ✗ ${result.name}${regressed}${describeReason(result)}`);
  }
  // 说明里没有线索时（如进程崩溃），原因在测试工具的输出里
  lines.push('  判题输出的最后几行：', ...outputTail(step.outcome).map((line) => `    ${line}`));
  return lines;
}

function describeReason(result: { message?: string; expected?: string; actual?: string }): string {
  const parts = [
    result.message?.split('\n')[0],
    result.expected === undefined ? undefined : `期望 ${firstLine(result.expected)}`,
    result.actual === undefined ? undefined : `实际 ${firstLine(result.actual)}`,
  ].filter((part) => part !== undefined && part !== '');
  return parts.length === 0 ? '' : `：${parts.join('；')}`;
}

function firstLine(text: string): string {
  const [line = '', ...rest] = text.split('\n');
  return rest.length > 0 || line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

export interface StepOutcome {
  dir: string;
  declared: number;
  outcome: JudgeOutcome;
}

/**
 * 核对课文「动手写」各步的说法：每一步满足的条数与 lesson.json 声明的一致；
 * 从起始代码、各步到参考答案，前一步满足的要求后一步都仍然满足。
 */
export function judgeSteps(
  starter: JudgeOutcome,
  steps: readonly StepOutcome[],
  solution: JudgeOutcome,
): Verdict {
  const details: string[] = [];
  steps.forEach((step, index) => {
    const passed = passedNames(step.outcome);
    if (passed === undefined) {
      details.push(`${step.dir}：${describeOutcome(step.outcome)}`, ...outputTail(step.outcome));
    } else if (passed.size !== step.declared) {
      const previous = steps[index - 1];
      details.push(
        `${step.dir}：声明满足 ${step.declared} 条，实际满足 ${passed.size} 条`,
        ...explainCountMismatch(step, passed, {
          label: previous?.dir ?? '起始代码',
          passed: passedNames(previous?.outcome ?? starter),
        }),
      );
    }
  });

  const chain = [
    { label: '起始代码', outcome: starter },
    ...steps.map((step) => ({ label: step.dir, outcome: step.outcome })),
    { label: '参考答案', outcome: solution },
  ];
  for (let index = 1; index < chain.length; index += 1) {
    const before = passedNames(chain[index - 1]!.outcome);
    const after = passedNames(chain[index]!.outcome);
    if (before === undefined || after === undefined) continue;
    const lost = [...before].filter((name) => !after.has(name));
    if (lost.length > 0) {
      details.push(
        `${chain[index - 1]!.label} 满足、${chain[index]!.label} 反而不满足：${lost.join('；')}`,
      );
    }
  }
  return details.length === 0
    ? { ok: true, summary: steps.map((step) => `${step.dir} ${step.declared} 条`).join('，') }
    : fail('与 lesson.json 声明的不一致', details);
}

/** 按豁免清单决定一条规则算失败、只警告，还是该从清单里删掉 */
export function ruleVerdict(result: RuleResult, lessonId: string, exemptions: Exemptions): Verdict {
  const findings = result.problems.map((message) => ({ rule: result.rule, message }));
  const { errors, warnings, stale } = triage(exemptions, lessonId, findings, [result.rule]);
  if (stale.length > 0) {
    return fail(`已经达标，从 ${JUDGE_EXEMPTIONS_FILE} 里删掉 ${lessonId} 的「${result.rule}」`);
  }
  if (errors.length > 0) {
    return fail(
      '判题分不出对错',
      errors.map((item) => item.message),
    );
  }
  if (warnings.length > 0) {
    return {
      ok: true,
      summary: '还没达标，在豁免清单里，只警告',
      warnings: warnings.map((item) => item.message),
    };
  }
  return { ok: true, summary: result.summary };
}

/** 课文「常见错误」各条的标题；没有课文、课文解析不了时返回 undefined，不核对标题 */
function mistakeTitles(repoRoot: string, lesson: Lesson): string[] | undefined {
  const file = lessonTextFile(repoRoot, lesson);
  if (file === undefined) return undefined;
  try {
    return measureLesson(readFileSync(file, 'utf8'), file).mistakeTitles;
  } catch {
    return undefined;
  }
}

/** 豁免清单：判题还分不出对错的课，只减不增 */
export const JUDGE_EXEMPTIONS_FILE = 'scripts/check-lessons/judge-exemptions.json';

/** 演示和自检的命令都要按约定完成；没有的，写明是哪条命令和它最后几行输出 */
export function judgeSmoke(results: readonly SmokeResult[]): Verdict {
  const bad = results.filter((result) => result.problem !== undefined);
  if (bad.length === 0) return { ok: true, summary: `${results.length} 条命令都符合约定` };
  return fail(
    `${results.length} 条命令中 ${bad.length} 条不符合约定`,
    bad.flatMap(({ command, problem, output }) => [
      `✗ ${command}：${problem}`,
      ...lastLines(output, 15).map((line) => `    ${line}`),
    ]),
  );
}

/** judge_checks/ 里的自检没有列进 smoke 时没有人会跑它，提醒一句 */
export function unlistedSelfChecks({ lessonDir, meta }: LessonLocation): Verdict | undefined {
  const listed = meta.smoke?.some(({ command }) =>
    [...command].some((arg) => arg.includes('judge_checks')),
  );
  if (listed === true || !existsSync(join(lessonDir, 'judge_checks'))) return undefined;
  return {
    ok: true,
    summary: '没有运行',
    reminders: [
      'judge_checks/ 没有列在 lesson.json 的 smoke 里，写法见 docs/05-课程编写规范.md「冒烟检查」',
    ],
  };
}

export type SmokeRunner = (location: LessonLocation) => Promise<SmokeResult[]>;

export interface CheckLessonOptions {
  /** 运行 lesson.json 的 smoke 声明的命令；不给时真的运行 */
  runSmoke?: SmokeRunner;
  /** 豁免清单；不给时所有课都要达标 */
  exemptions?: Exemptions;
  /** 课程声明的检查（如竞态检测）这台机器做不了时算失败，默认只提醒 */
  requireEveryCheck?: boolean;
  /** 检查哪一档，默认 full */
  level?: Level;
}

/** 检查一节已上线课程。缺课程目录或 lesson.json 有问题时记为失败：已上线就意味着学习者能 start / test 它。 */
export async function checkLesson(
  repoRoot: string,
  curriculum: Curriculum,
  lesson: Lesson,
  runJudge: Judge,
  options: CheckLessonOptions = {},
): Promise<LessonReport> {
  const dir = lessonDirOf(repoRoot, lesson);
  if (!existsSync(dir)) {
    const message = `已上线，但缺少课程目录 lessons/${expectedStageSlug(lesson.stage)}/${lesson.slug}`;
    return { lesson, checks: [{ label: '课程', verdict: fail(message) }] };
  }

  let location: LessonLocation;
  try {
    location = locateLesson(repoRoot, curriculum, lesson.id);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return { lesson, checks: [{ label: '课程', verdict: fail(error.message) }] };
  }

  const level = options.level ?? 'full';
  // 同一节课的几次判题依次进行：它们共用课程目录（如 uv 的虚拟环境），并行可能互相干扰
  const starter = level === 'strength' ? undefined : await runJudge(location, location.starterDir);
  const steps: StepOutcome[] = [];
  for (const step of starter === undefined ? [] : (location.meta.steps ?? [])) {
    steps.push({
      dir: step.dir,
      declared: step.passed,
      outcome: await runJudge(location, join(location.lessonDir, step.dir)),
    });
  }
  // strength 档也要判参考答案：错误实现和其他正确写法都在它上面改，它没通过就说明不了什么
  const solutionStarted = Date.now();
  const solution = await runJudge(location, location.solutionDir);
  const solutionMs = Date.now() - solutionStarted;

  const requireEveryCheck = options.requireEveryCheck ?? false;
  const unchecked = requireEveryCheck ? undefined : uncheckedOf(solution);
  const checks: Check[] = [];
  if (starter !== undefined) {
    checks.push(
      { label: '起始代码', verdict: judgeStarter(starter) },
      { label: '参考答案', verdict: judgeSolution(solution, { requireEveryCheck }) },
      {
        label: '用例名',
        verdict: compareCaseNames(
          [
            { label: '起始代码', outcome: starter },
            ...steps.map((step) => ({ label: step.dir, outcome: step.outcome })),
          ],
          solution,
        ),
      },
    );
  } else if (!isPassed(solution)) {
    // 这一档后面的错误实现、其他正确写法都会跳过，不报出来就成了悄悄通过
    const verdict = judgeSolution(solution);
    checks.push({
      label: '参考答案',
      verdict: fail(
        `没有通过（${describeOutcome(solution)}），没法检查错误实现和其他正确写法`,
        verdict.ok ? [] : verdict.details,
      ),
    });
  }
  if (level !== 'base') {
    const smoke = location.meta.smoke ?? [];
    if (smoke.length > 0) {
      const run = options.runSmoke ?? defaultSmoke(repoRoot, process.env);
      checks.push({ label: '演示冒烟', verdict: judgeSmoke(await run(location)) });
    }
    const unlisted = unlistedSelfChecks(location);
    if (unlisted !== undefined) checks.push({ label: '判题自检', verdict: unlisted });
  }
  if (starter !== undefined && steps.length > 0) {
    checks.push({
      label: '分步快照',
      verdict: uncheckedOnly(judgeSteps(starter, steps, solution), unchecked),
    });
    checks.push({
      label: '快照文件',
      verdict: compareSnapshotFiles(
        location,
        steps.map((step) => step.dir),
        referencedFiles(repoRoot, lesson),
        lesson.kind === 'project'
          ? { project: true, mentioned: mentionedNames(lessonText(repoRoot, lesson) ?? '') }
          : {},
      ),
    });
  }

  const strength = await checkJudgeStrength(
    location,
    { starter, solution },
    mistakeTitles(repoRoot, lesson),
    runJudge,
    { variants: level !== 'base' },
  );
  for (const result of strength ?? []) {
    checks.push({
      label: result.rule,
      verdict: uncheckedOnly(
        ruleVerdict(result, lesson.id, options.exemptions ?? new Map()),
        unchecked,
      ),
    });
  }
  // 参考答案判得慢不慢由 base 档提醒，strength 档不重复说
  return { lesson, checks, ...(starter === undefined ? {} : { solutionMs }) };
}

function lessonTextFile(repoRoot: string, lesson: Lesson): string | undefined {
  const dir = join(repoRoot, 'site/docs', expectedStageSlug(lesson.stage), lesson.slug);
  return ['index.mdx', 'index.md'].map((name) => join(dir, name)).find(existsSync);
}

/** 课文全文；没有课文时返回 undefined */
export function lessonText(repoRoot: string, lesson: Lesson): string | undefined {
  const file = lessonTextFile(repoRoot, lesson);
  return file === undefined ? undefined : readFileSync(file, 'utf8');
}

/**
 * 课文正文的行内代码里出现过的文件名和路径（如 `src/useChat.ts` 记下 src/useChat.ts 和 useChat.ts）。
 * 围栏代码块不算正文，先去掉。
 */
export function mentionedNames(text: string): Set<string> {
  const body = text.replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm, '');
  const names = new Set<string>();
  for (const [, span = ''] of body.matchAll(/`([^`\n]+)`/g)) {
    for (const token of span.split(/[\s'"(),:;]+/)) {
      const path = token.replace(/^\.\//, '');
      if (path === '') continue;
      names.add(path);
      names.add(path.split('/').at(-1)!);
    }
  }
  return names;
}

/** 课文里用 file="…" 引用的文件（绝对路径）。找不到课文时返回空集合，所有快照文件都按「没被引用」核对。 */
export function referencedFiles(repoRoot: string, lesson: Lesson): Set<string> {
  const file = lessonTextFile(repoRoot, lesson);
  if (file === undefined) return new Set();
  const dir = dirname(file);
  const source = readFileSync(file, 'utf8');
  return new Set(
    [...source.matchAll(/\bfile=["']([^"']+)["']/g)].map((match) => resolve(dir, match[1]!)),
  );
}

/**
 * 实战课（总表里 kind 为 project）：课文不给完整代码，快照里必然有「写到一半」的文件。
 * 课文没引用的快照文件满足其一即可：与参考答案相同；与起始代码相同；文件名在课文正文的行内代码里提到过。
 * 都不满足的（随手多放的、忘了更新的）照样报出来。
 */
function compareProjectSnapshots(
  location: LessonLocation,
  stepDirs: readonly string[],
  referenced: ReadonlySet<string>,
  mentioned: ReadonlySet<string>,
): Verdict {
  const details: string[] = [];
  const same = (file: string, other: string) => existsSync(other) && sameContent(file, other);
  for (const stepDir of stepDirs) {
    const root = join(location.lessonDir, stepDir);
    if (!existsSync(root)) continue;
    for (const file of listFiles(root)) {
      if (referenced.has(file)) continue;
      const rel = relative(root, file).split(sep).join('/');
      if (
        same(file, join(location.solutionDir, rel)) ||
        same(file, join(location.starterDir, rel))
      ) {
        continue;
      }
      if (mentioned.has(rel) || mentioned.has(rel.split('/').at(-1)!)) continue;
      details.push(
        `${stepDir}/${rel}：和参考答案、起始代码的同名文件都不一致，课文正文的行内代码里也没有提到它`,
      );
    }
  }
  return details.length === 0
    ? { ok: true, summary: '实战课：快照文件都与参考答案或起始代码相同，或在课文里提到' }
    : fail('快照里有说不清来历的文件', details);
}

/**
 * 快照目录里会进仓库的文件。用 git 列出，__pycache__、.DS_Store 这类被 .gitignore 忽略的生成文件不算；
 * 不在 git 仓库里时（如单测的临时目录）逐个遍历，跳过常见的生成目录。
 */
function listFiles(dir: string): string[] {
  const git = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'],
    { cwd: dir, encoding: 'utf8' },
  );
  if (git.error === undefined && git.status === 0) {
    return git.stdout
      .split('\0')
      .filter((file) => file !== '')
      .map((file) => join(dir, file))
      .filter((path) => existsSync(path));
  }
  return walkFiles(dir);
}

const GENERATED_DIRS = new Set([
  'node_modules',
  'target',
  '__pycache__',
  '.pytest_cache',
  '.ruff_cache',
  '.venv',
]);

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return GENERATED_DIRS.has(entry.name) ? [] : walkFiles(path);
    return entry.isFile() && !/\.py[cod]$/.test(entry.name) ? [path] : [];
  });
}

/** 两份同名文件内容相同。pom.xml 自己的 groupId、artifactId 每份都不同，不比。 */
function sameContent(file: string, other: string): boolean {
  if (basename(file) !== 'pom.xml') return readFileSync(file).equals(readFileSync(other));
  const [left, right] = [file, other].map((path) =>
    withoutMavenIdentity(readFileSync(path, 'utf8')),
  );
  return left === right;
}

/**
 * 快照里课文没引用的文件，学习者在这一步不会改到：已经改完的与参考答案相同，后面才改的与起始代码相同。
 * 两边都不一样的报出来，否则参考答案或起始代码改了（如修了一个 bug），快照会悄悄留在旧版本。
 */
export function compareSnapshotFiles(
  location: LessonLocation,
  stepDirs: readonly string[],
  referenced: ReadonlySet<string>,
  options: { project?: boolean; mentioned?: ReadonlySet<string> } = {},
): Verdict {
  if (options.project === true) {
    return compareProjectSnapshots(location, stepDirs, referenced, options.mentioned ?? new Set());
  }
  const details: string[] = [];
  for (const stepDir of stepDirs) {
    const root = join(location.lessonDir, stepDir);
    if (!existsSync(root)) continue; // 目录不存在已由判题那一项报出
    for (const file of listFiles(root)) {
      if (referenced.has(file)) continue;
      const rel = relative(root, file);
      const counterparts = [location.solutionDir, location.starterDir]
        .map((dir) => join(dir, rel))
        .filter((path) => existsSync(path));
      const display = `${stepDir}/${rel.split(sep).join('/')}`;
      if (counterparts.length === 0) {
        details.push(`${display}：课文没有引用它，参考答案和起始代码里也没有同名文件`);
      } else if (!counterparts.some((path) => sameContent(file, path))) {
        details.push(`${display}：课文没有引用它，但和参考答案、起始代码的同名文件都不一致`);
      }
    }
  }
  return details.length === 0
    ? { ok: true, summary: '课文没引用的文件都与参考答案或起始代码一致' }
    : fail('快照和参考答案、起始代码都对不上', details);
}

/**
 * 对所有已上线课程判题。不同课程之间并行（最多 jobs 个），结果按总表顺序返回。
 * 判题里有计时类用例，并行数太高会让机器忙不过来而误判，默认只开 2 个。
 */
export async function checkLessons(
  repoRoot: string,
  curriculum: Curriculum,
  runJudge: Judge,
  options: CheckLessonOptions & {
    jobs?: number;
    shard?: Shard;
    /** 只检查这几节，写编号；不给时检查全部已上线课程 */
    only?: readonly string[];
    onReport?: (report: LessonReport) => void;
  } = {},
): Promise<LessonReport[]> {
  const lessons = shardLessons(
    curriculum.lessons.filter(
      (lesson) => lesson.status === 'published' && options.only?.includes(lesson.id) !== false,
    ),
    options.shard,
  );
  const reports: (LessonReport | undefined)[] = lessons.map(() => undefined);
  let next = 0;
  const worker = async () => {
    while (next < lessons.length) {
      const index = next;
      next += 1;
      const started = Date.now();
      const report = await checkLesson(repoRoot, curriculum, lessons[index]!, runJudge, options);
      report.durationMs = Date.now() - started;
      reports[index] = report;
      options.onReport?.(report);
    }
  };
  const jobs = Math.max(1, Math.min(options.jobs ?? 2, lessons.length));
  await Promise.all(Array.from({ length: jobs }, worker));
  return reports.filter((report): report is LessonReport => report !== undefined);
}

export function reportPassed(report: LessonReport): boolean {
  return report.checks.every((check) => check.verdict.ok);
}

export const defaultSmoke =
  (repoRoot: string, env: NodeJS.ProcessEnv): SmokeRunner =>
  (location) =>
    runSmoke(repoRoot, location, env);

export function defaultJudge(env: NodeJS.ProcessEnv): Judge {
  return (location, targetDir) => {
    if (!existsSync(targetDir)) {
      return Promise.resolve({
        kind: 'no-report',
        reason: `目录不存在：${relative(process.cwd(), targetDir)}`,
        output: '',
      });
    }
    return judge(location, { targetDir, env });
  };
}
