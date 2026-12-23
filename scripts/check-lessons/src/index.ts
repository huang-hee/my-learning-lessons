import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readExemptions } from '@mll/curriculum/exemptions';
import { loadCurriculum } from '@mll/curriculum/node';
import { killAll, markInterrupted } from '@mll/lesson-cli';
import {
  checkLessons,
  defaultJudge,
  defaultSmoke,
  JUDGE_EXEMPTIONS_FILE,
  LEVELS,
  parseLevel,
  parseShard,
  reportPassed,
  type Judge,
  type LessonReport,
  type Level,
  type Shard,
  type SmokeRunner,
} from './check.ts';
import { JUDGE_RULES } from './strength.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `用法：pnpm check:lessons [--jobs <数>] [--shard <第几片>/<总片数>] [--lesson <编号>] [--level <档位>]
  --jobs    同时判题的课程数，默认 2
  --shard   只检查其中一片，如 --shard 2/3；已上线的课程按总表顺序轮流分到各片
  --lesson  只检查这几节，用逗号隔开，如 --lesson 3.8,3.9
  --level   检查哪一档，默认 full
            base      起始代码、参考答案、用例名、分步快照、快照文件、空实现
            strength  错误实现、其他正确写法、smoke 声明的演示和自检、豁免清单
            full      两档都检查`;

let values: { jobs?: string; shard?: string; lesson?: string; level?: string };
try {
  ({ values } = parseArgs({
    options: {
      jobs: { type: 'string' },
      shard: { type: 'string' },
      lesson: { type: 'string' },
      level: { type: 'string' },
    },
  }));
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  process.exit(2);
}
const jobs = values.jobs === undefined ? undefined : Number(values.jobs);
if (jobs !== undefined && (!Number.isInteger(jobs) || jobs < 1)) {
  console.error(`--jobs 应为正整数，实际为「${values.jobs}」\n\n${USAGE}`);
  process.exit(2);
}
let shard: Shard | undefined;
if (values.shard !== undefined) {
  shard = parseShard(values.shard);
  if (shard === undefined) {
    console.error(
      `--shard 应写成「第几片/总片数」，如 2/3，且第几片在 1 到总片数之间；实际为「${values.shard}」\n\n${USAGE}`,
    );
    process.exit(2);
  }
}
const level = parseLevel(values.level ?? 'full');
if (level === undefined) {
  console.error(`--level 应为 ${LEVELS.join('、')} 之一，实际为「${values.level}」\n\n${USAGE}`);
  process.exit(2);
}
const curriculum = loadCurriculum();
const only = values.lesson
  ?.split(',')
  .map((id) => id.trim())
  .filter((id) => id !== '');
const unknown = only?.filter(
  (id) => !curriculum.lessons.some((lesson) => lesson.id === id && lesson.status === 'published'),
);
if (only?.length === 0 || (unknown !== undefined && unknown.length > 0)) {
  console.error(`--lesson 里没有已上线的课程：${unknown?.join('、') || '（空）'}\n\n${USAGE}`);
  process.exit(2);
}

/** docs/05-课程编写规范.md：整节课判题不超过 15 秒 */
const SLOW_JUDGE_MS = 15_000;

function print(report: LessonReport): void {
  const lines = [`${report.lesson.id} ${report.lesson.title}`];
  for (const { label, verdict } of report.checks) {
    const notes = verdict.ok
      ? [...(verdict.warnings ?? []), ...(verdict.reminders ?? [])]
      : verdict.details;
    lines.push(
      `  ${verdict.ok ? (notes.length === 0 ? '✓' : '!') : '✗'} ${label}：${verdict.summary}`,
    );
    for (const line of notes) lines.push(`      ${line}`);
  }
  if ((report.solutionMs ?? 0) > SLOW_JUDGE_MS) {
    lines.push(
      `  ! 参考答案判一次用了 ${Math.round(report.solutionMs! / 1000)} 秒，规范是不超过 ${SLOW_JUDGE_MS / 1000} 秒（只提醒）`,
    );
  }
  // 课程并行判题，整节课一次打印，输出不会交错
  console.log(lines.join('\n'));
}

// 判题会启动子进程、建临时目录，被打断时一并收拾干净
let interrupted = false;
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (interrupted) return;
    interrupted = true;
    markInterrupted();
    void killAll().finally(() => process.exit(EXIT_CODES[signal]));
  });
}

// 作者反复检查时，uv 只用本机已有的依赖，免得判题中途联网、结果跟着网络变。读者用的 pnpm lesson 不设：
// 第一次判题要能下载依赖。全新的机器（如 CI）也要下载，在外面设 UV_OFFLINE=0
process.env['UV_OFFLINE'] ??= '1';

const runJudge = defaultJudge(process.env);
/** 被打断后，正在跑的判题会因为子进程结束而返回；这时不再开始下一次，免得又留下临时目录 */
const judgeUntilInterrupted: Judge = (location, targetDir) =>
  interrupted ? new Promise(() => {}) : runJudge(location, targetDir);
const smoke = defaultSmoke(repoRoot, process.env);
const smokeUntilInterrupted: SmokeRunner = (location) =>
  interrupted ? new Promise(() => {}) : smoke(location);

const { exemptions, problems } = readExemptions(repoRoot, JUDGE_EXEMPTIONS_FILE, {
  rules: JUDGE_RULES,
  lessonIds: new Set(curriculum.lessons.map((lesson) => lesson.id)),
});
// 清单本身的核对属于 strength 档
if (level !== 'base' && problems.length > 0) {
  console.error(
    [`${JUDGE_EXEMPTIONS_FILE} 有问题：`, ...problems.map((text) => `  - ${text}`)].join('\n'),
  );
  process.exit(1);
}

const LEVEL_NAMES: Record<Level, string | undefined> = {
  base: '基本档',
  strength: '强度档',
  full: undefined,
};
const LEVEL_CHECKS: Record<Level, string> = {
  base: '起始代码必须不通过，参考答案必须通过，用例名一致，分步快照与 lesson.json 声明一致，空实现判为不通过',
  strength:
    '错误实现判为不通过，其他正确写法判为通过，声明了 smoke 的课演示能跑起来，豁免清单里没有已经达标的',
  full: '起始代码必须不通过，参考答案必须通过，用例名一致，分步快照与 lesson.json 声明一致，空实现和错误实现判为不通过，声明了 smoke 的课演示能跑起来',
};
/** 这次检查的范围，如「基本档，第 2/6 片」；检查全部时为空 */
const scope = [
  LEVEL_NAMES[level],
  shard === undefined ? undefined : `第 ${shard.index}/${shard.total} 片`,
]
  .filter((part) => part !== undefined)
  .join('，');
console.log(`判题检查${scope === '' ? '' : `（${scope}）`}：${LEVEL_CHECKS[level]}\n`);
const started = Date.now();
const reports = await checkLessons(repoRoot, curriculum, judgeUntilInterrupted, {
  exemptions,
  level,
  runSmoke: smokeUntilInterrupted,
  // GitHub Actions 等 CI 都会设置 CI=true。那里必须真的做竞态检测，本机做不了时只提醒
  requireEveryCheck: process.env['CI'] === 'true',
  ...(only === undefined ? {} : { only }),
  ...(jobs === undefined ? {} : { jobs }),
  ...(shard === undefined ? {} : { shard }),
  onReport: print,
});

if (reports.length === 0) {
  console.log(
    shard === undefined
      ? '还没有已上线的课程，没有要检查的'
      : `第 ${shard.index}/${shard.total} 片没有分到课程（已上线的课程比片数少），直接通过`,
  );
  process.exit(0);
}

// 各课耗时，从慢到快列前 5 节，用来判断要不要加片
const slowest = [...reports]
  .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
  .slice(0, 5)
  .map((report) => `${report.lesson.id} ${Math.round((report.durationMs ?? 0) / 1000)} 秒`);
console.log(`\n耗时最长的 ${slowest.length} 节：${slowest.join('、')}`);

const exempted = reports.filter((report) =>
  report.checks.some(({ verdict }) => verdict.ok && verdict.warnings !== undefined),
);
if (exempted.length > 0) {
  console.log(`豁免清单里还有 ${exempted.length} 节没达标（只警告）`);
}

const reminded = reports.filter((report) =>
  report.checks.some(({ verdict }) => verdict.ok && verdict.reminders !== undefined),
);
if (reminded.length > 0) {
  console.log(
    `有 ${reminded.length} 节的检查这台电脑没有做全（只提醒）：${reminded.map((report) => report.lesson.id).join('、')}`,
  );
}

const failed = reports.filter((report) => !reportPassed(report));
const seconds = Math.round((Date.now() - started) / 1000);
const prefix = scope === '' ? '' : `${scope}：`;
console.log(
  failed.length === 0
    ? `${prefix}全部 ${reports.length} 节已上线课程检查通过（${seconds} 秒）`
    : `${prefix}${reports.length} 节已上线课程中 ${failed.length} 节没通过：${failed.map((report) => report.lesson.id).join('、')}（${seconds} 秒）`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
