import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCurriculum } from '@mll/curriculum/node';
import { killAll } from '@mll/lesson-cli';
import { checkLessons, defaultJudge, reportPassed, type LessonReport } from './check.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const { values } = parseArgs({ options: { jobs: { type: 'string' } } });
const jobs = values.jobs === undefined ? undefined : Number(values.jobs);
if (jobs !== undefined && (!Number.isInteger(jobs) || jobs < 1)) {
  console.error(`--jobs 应为正整数，实际为「${values.jobs}」`);
  process.exit(2);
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
  '判题检查：起始代码必须不通过，参考答案必须通过，用例名一致，分步快照与 lesson.json 声明一致\n',
);
const started = Date.now();
const reports = await checkLessons(repoRoot, loadCurriculum(), defaultJudge(process.env), {
  ...(jobs === undefined ? {} : { jobs }),
  onReport: print,
});

const failed = reports.filter((report) => !reportPassed(report));
const seconds = Math.round((Date.now() - started) / 1000);
console.log(
  failed.length === 0
    ? `\n全部 ${reports.length} 节已上线课程检查通过（${seconds} 秒）`
    : `\n${reports.length} 节已上线课程中 ${failed.length} 节没通过：${failed.map((report) => report.lesson.id).join('、')}（${seconds} 秒）`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
