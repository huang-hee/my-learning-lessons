import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { environmentProblem, type JudgeOutcome } from '@mll/lesson-cli';

/**
 * 错误实现：每节课自带的「写错了的参考答案」，用来验证判题分得出对错。
 * 清单在课程目录的 wrong/cases.json，写法见 docs/05-课程编写规范.md「错误实现」。
 */
export const WRONG_DIR = 'wrong';
export const WRONG_FILE = `${WRONG_DIR}/cases.json`;

/** 把参考答案里的一段原文换成另一段；find 必须恰好出现一次 */
export interface WrongEdit {
  file: string;
  find: string;
  replace: string;
}

/** 在参考答案上怎么改 */
export interface Changes {
  edits: WrongEdit[];
  /** 清单所在目录下的目录名，里面的文件叠加到参考答案上 */
  files: string | undefined;
}

export interface WrongCase extends Changes {
  /** 错在哪：「常见错误」里的一条，或一种投机写法 */
  kind: 'mistake' | 'shortcut';
  title: string;
  /** 应当判为没满足的要求；编译不过的写法为 'compile-error' */
  fails: string[] | 'compile-error';
}

/** 每节课至少要有的份数：常见错误和投机写法各一份 */
export const MIN_CASES = { mistake: 1, shortcut: 1 } as const;

export interface WrongCasesResult {
  cases: WrongCase[];
  problems: string[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 多行原文可以写成字符串数组，一项一行 */
function readText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((line) => typeof line === 'string')) {
    return value.join('\n');
  }
  return undefined;
}

/** 只能指到被测目录里面的相对路径 */
function isInnerPath(path: string): boolean {
  const normalized = normalize(path);
  return normalized !== '.' && !normalized.startsWith('..') && !/^(?:[\\/]|[a-z]:)/i.test(path);
}

/** 解析「在参考答案上怎么改」：edits 和 files。base 是 files 所在的目录 */
export function parseChanges(
  value: Record<string, unknown>,
  label: string,
  base: string,
  problems: string[],
): Changes {
  const edits: WrongEdit[] = [];
  const rawEdits = value['edits'] ?? [];
  if (!Array.isArray(rawEdits)) problems.push(`${label}的 edits 应为数组`);
  else {
    rawEdits.forEach((edit: unknown, index) => {
      const file = isRecord(edit) ? edit['file'] : undefined;
      const find = isRecord(edit) ? readText(edit['find']) : undefined;
      const replace = isRecord(edit) ? readText(edit['replace']) : undefined;
      if (typeof file !== 'string' || !isInnerPath(file) || !find || replace === undefined) {
        problems.push(
          `${label}的 edits[${index}] 要写 file（相对参考答案目录的路径）、find 和 replace（字符串，或一项一行的数组）`,
        );
      } else {
        edits.push({ file, find, replace });
      }
    });
  }
  const files = value['files'];
  if (files !== undefined && (typeof files !== 'string' || !isInnerPath(files))) {
    problems.push(`${label}的 files 应为 ${base}/ 下的目录名`);
  }
  if (Array.isArray(rawEdits) && rawEdits.length === 0 && files === undefined) {
    problems.push(`${label}没有写怎么改：edits（改几处）和 files（叠加整个文件）至少写一个`);
  }
  return { edits, files: files as string | undefined };
}

const CASE_KEYS = new Set(['mistake', 'shortcut', 'edits', 'files', 'fails', 'expect']);

function parseCase(value: unknown, label: string, problems: string[]): WrongCase | undefined {
  if (!isRecord(value)) {
    problems.push(`${label}应为对象`);
    return undefined;
  }
  const before = problems.length;
  for (const key of Object.keys(value)) {
    if (!CASE_KEYS.has(key)) {
      problems.push(`${label}有不认识的字段「${key}」，可用：${[...CASE_KEYS].join('、')}`);
    }
  }
  const { mistake, shortcut, fails, expect } = value;
  const title = mistake ?? shortcut;
  if ((mistake === undefined) === (shortcut === undefined) || typeof title !== 'string') {
    problems.push(
      `${label}要写 mistake（「常见错误」里那一条的标题）或 shortcut（这种投机写法是什么），二选一`,
    );
  }

  const { edits, files } = parseChanges(value, label, WRONG_DIR, problems);
  const failsList =
    Array.isArray(fails) && fails.length > 0 && fails.every((name) => typeof name === 'string')
      ? fails
      : undefined;
  if (expect !== undefined ? expect !== 'compile-error' || fails !== undefined : !failsList) {
    problems.push(
      `${label}要写 fails：应当判为没满足的要求，至少一条，和判题输出逐字一致；编译不过的写法改写 "expect": "compile-error"`,
    );
  }
  if (problems.length > before) return undefined;
  return {
    kind: mistake === undefined ? 'shortcut' : 'mistake',
    title: title as string,
    edits,
    files,
    fails: failsList ?? 'compile-error',
  };
}

/** 标题重复、目录不存在、目录没被用到 */
export function listProblems(
  lessonDir: string,
  base: string,
  cases: readonly (Changes & { title: string })[],
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { title, files } of cases) {
    if (seen.has(title)) problems.push(`「${title}」写了两份，标题要能区分`);
    seen.add(title);
    if (files !== undefined && !existsSync(join(lessonDir, base, files))) {
      problems.push(`「${title}」的目录 ${base}/${files} 不存在`);
    }
  }
  // 没被引用的目录多半是改名、删用例时漏下的
  const used = new Set(cases.map((item) => item.files?.split(/[\\/]/)[0]));
  for (const entry of readdirSync(join(lessonDir, base), { withFileTypes: true })) {
    if (entry.isDirectory() && !used.has(entry.name)) {
      problems.push(`${base}/${entry.name}/ 没有被 cases.json 用到`);
    }
  }
  return problems;
}

/** 读错误实现清单；没有这个文件时返回 undefined。mistakeTitles 是课文「常见错误」各条的标题。 */
export function readWrongCases(
  lessonDir: string,
  mistakeTitles: readonly string[] | undefined,
): WrongCasesResult | undefined {
  const path = join(lessonDir, WRONG_FILE);
  if (!existsSync(path)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { cases: [], problems: [`${WRONG_FILE} 不是合法的 JSON：${(error as Error).message}`] };
  }
  const list = isRecord(data) ? data['cases'] : undefined;
  if (!Array.isArray(list)) {
    return { cases: [], problems: [`${WRONG_FILE} 应为 { "cases": [ … ] }`] };
  }

  const problems: string[] = [];
  const cases = list.flatMap((item: unknown, index) => {
    const parsed = parseCase(item, `第 ${index + 1} 份`, problems);
    return parsed === undefined ? [] : [parsed];
  });
  problems.push(...listProblems(lessonDir, WRONG_DIR, cases));
  for (const item of cases) {
    if (item.kind === 'mistake' && mistakeTitles?.includes(item.title) === false) {
      problems.push(
        `「${item.title}」不是课文「常见错误」里的标题，应为其中之一：${mistakeTitles.join('；')}`,
      );
    }
  }
  if (problems.length === 0) {
    for (const kind of ['mistake', 'shortcut'] as const) {
      const count = cases.filter((item) => item.kind === kind).length;
      if (count < MIN_CASES[kind]) {
        problems.push(
          kind === 'mistake'
            ? `至少要有 ${MIN_CASES.mistake} 份 mistake（课文「常见错误」里的写法）`
            : `至少要有 ${MIN_CASES.shortcut} 份 shortcut（写死输出、去掉关键一步这类投机写法）`,
        );
      }
    }
  }
  return { cases, problems };
}

/** 在参考答案的副本 dir 上改出这一份写法。原文对不上时抛错：参考答案改过了，清单要跟着改。 */
export function applyChanges(dir: string, baseDir: string, item: Changes): void {
  if (item.files !== undefined) {
    cpSync(join(baseDir, item.files), dir, { recursive: true });
  }
  for (const { file, find, replace } of item.edits) {
    const path = join(dir, ...file.split('/'));
    if (!path.startsWith(dir + sep) || !existsSync(path)) {
      throw new Error(`参考答案里没有 ${file}`);
    }
    const source = readFileSync(path, 'utf8');
    const count = source.split(find).length - 1;
    if (count !== 1) {
      throw new Error(
        `${file} 里要替换的原文出现了 ${count} 次，应恰好 1 次：${find.trim().split('\n')[0]}`,
      );
    }
    // 用函数作替换值：字符串里的 $& 这类记号会被当成特殊写法
    writeFileSync(
      path,
      source.replace(find, () => replace),
    );
  }
}

export interface WrongOutcome {
  item: WrongCase;
  /** 没能改出这份错误实现时的原因 */
  error?: string;
  outcome?: JudgeOutcome;
}

/** 编译没过、测试文件加载不了：判题根本没有检验行为 */
function didNotLoad(outcome: JudgeOutcome): boolean {
  return outcome.kind === 'completed' && outcome.results.some((result) => result.loadFailed);
}

/** 没满足不是因为判题跑到了那一条，而是测试没跑起来：这样的「判不过」说明不了判题分得出对错 */
function whyUntrusted(outcome: JudgeOutcome, fails: WrongCase['fails']): string | undefined {
  if (outcome.kind === 'spawn-error') return `无法启动 ${outcome.command}（${outcome.reason}）`;
  if (outcome.kind === 'no-report') {
    return outcome.environment === true ? oneLine(outcome.reason) : undefined;
  }
  if (outcome.kind !== 'completed') return undefined;
  const loadFailure = outcome.results.find((result) => result.loadFailed);
  if (loadFailure?.message?.startsWith('Maven 构建没有完成') === true) {
    return oneLine(`${loadFailure.message}：${loadFailure.actual ?? ''}`);
  }
  if (loadFailure !== undefined || fails === 'compile-error') return undefined;
  for (const { name, passed, skipped, message, actual, stack } of outcome.results) {
    if (passed || !fails.includes(name)) continue;
    const reason = oneLine([message, actual].filter((part) => part !== undefined).join('：'));
    if (skipped === true) return `「${name}」没有跑到${reason === '' ? '' : `（${reason}）`}`;
    const problem = environmentProblem([message, actual, stack].join('\n'));
    if (problem !== undefined) return `「${name}」失败是因为电脑的问题（${oneLine(problem)}）`;
  }
  return undefined;
}

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ');

/** 核对一份错误实现的判题结果；返回问题，没有问题时返回空数组 */
export function wrongCaseProblems(
  { item, error, outcome }: WrongOutcome,
  requirements: ReadonlySet<string>,
): string[] {
  const label = `「${item.title}」`;
  if (outcome === undefined) return [`${label}没能运行：${error ?? '原因不明'}`];
  const untrusted = whyUntrusted(outcome, item.fails);
  if (untrusted !== undefined) return [`${label}结果不可信，要重跑：${untrusted}`];

  if (item.fails === 'compile-error') {
    return didNotLoad(outcome) ? [] : [`${label}声明为编译不过，实际通过了编译`];
  }
  const unknown = item.fails.filter((name) => !requirements.has(name));
  if (unknown.length > 0) {
    return [`${label}的 fails 里有判题没有的要求：${unknown.join('；')}`];
  }
  if (outcome.kind !== 'completed') {
    const reason =
      outcome.kind === 'timeout'
        ? '判题超时：可能卡住的调用要在用例里限时，学习者写错时才能看到是哪一条'
        : '判题没有跑完，说不出是哪条要求没满足';
    return [`${label}${reason}`];
  }
  if (didNotLoad(outcome)) {
    const reason = outcome.results.find((result) => result.loadFailed)?.message ?? '';
    return [
      `${label}没有通过编译或加载，判题没有检验到行为（${reason.split('\n')[0]}）。写成能编译的错误；本来就该编译不过的，改写 "expect": "compile-error"`,
    ];
  }
  const passed = new Set(
    outcome.results.filter((result) => result.passed).map((result) => result.name),
  );
  const missed = item.fails.filter((name) => passed.has(name));
  if (missed.length === 0) return [];
  const failed = outcome.results.filter((result) => !result.passed).map((result) => result.name);
  const actually =
    failed.length === 0 ? '全部要求都满足了' : `实际没满足的是：${failed.join('；')}`;
  return [`${label}应当让这些要求不满足，判题却放过了：${missed.join('；')}。${actually}`];
}
