import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCurriculum } from '@mll/curriculum/node';
import { killAll } from '@mll/lesson-cli';
import {
  checkLessons,
  defaultJudge,
  parseShard,
  reportPassed,
  type LessonReport,
  type Shard,
} from './check.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const USAGE = `用法：pnpm check:lessons [--jobs <数>] [--shard <第几片>/<总片数>]
  --jobs   同时判题的课程数，默认 2
  --shard  只检查其中一片，如 --shard 2/3；已上线的课程按总表顺序轮流分到各片`;

let values: { jobs?: string; shard?: string };
try {
  ({ values } = parseArgs({ options: { jobs: { type: 'string' }, shard: { type: 'string' } } }));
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

function print(report: LessonReport): void {
  const lines = [`${report.lesson.id} ${report.lesson.title}`];
  for (const { label, verdict } of report.checks) {
    lines.push(`  ${verdict.ok ? '✓' : '✗'} ${label}：${verdict.summary}`);
    if (!verdict.ok) for (const line of verdict.details) lines.push(`      ${line}`);
  }
  // 课程并行判题，整节课一次打印，输出不会交错
  console.log(lines.join('\n'));
}

// 判题会启动子进程，被 Ctrl+C 打断时一并结束
process.once('SIGINT', () => {
  void killAll().finally(() => process.exit(130));
});

console.log(
  `判题检查${shard === undefined ? '' : `（第 ${shard.index}/${shard.total} 片）`}：起始代码必须不通过，参考答案必须通过，用例名一致，分步快照与 lesson.json 声明一致\n`,
);
const started = Date.now();
const reports = await checkLessons(repoRoot, loadCurriculum(), defaultJudge(process.env), {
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

const failed = reports.filter((report) => !reportPassed(report));
const seconds = Math.round((Date.now() - started) / 1000);
const scope = shard === undefined ? '' : `第 ${shard.index}/${shard.total} 片：`;
console.log(
  failed.length === 0
    ? `${scope}全部 ${reports.length} 节已上线课程检查通过（${seconds} 秒）`
    : `${scope}${reports.length} 节已上线课程中 ${failed.length} 节没通过：${failed.map((report) => report.lesson.id).join('、')}（${seconds} 秒）`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
