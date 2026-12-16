import { join } from 'node:path';
import { startPostgres } from '@mll/lesson-kit/services';
import { ALL_RUNS, runLearnerTests, validCases } from './learner-runner.ts';

/**
 * pnpm lesson demo 2.18：把测试在正确实现、8 个错误实现上各跑一遍，再在正确实现上倒序、打乱顺序各跑一遍，
 * 一幕一遍，看哪个测试发现了哪种错误。不加 --mine 时跑参考答案的测试，加了跑 workspace/2.18 里自己写的。
 */
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const scenes = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪'];

console.log('正在启动临时的 PostgreSQL……');
const postgres = await startPostgres();
console.log(`正在把测试跑 ${ALL_RUNS.length} 遍……\n`);
let report;
try {
  report = await runLearnerTests(target, { databaseUrl: postgres.url, cleanupOnSignal: true });
} finally {
  await postgres.stop();
}
if (report.kind !== 'finished') {
  console.log(
    report.kind === 'timeout'
      ? `测试超过 ${report.timeoutMs / 1000} 秒还没跑完，已强制结束：多半有死循环`
      : `测试工具没能跑完：\n${report.output.trim().split('\n').slice(-10).join('\n')}`,
  );
  process.exitCode = 1;
}
const valid = validCases(report);

/** 各文件的结果是并行跑出来的，先后不定：按文件排好，同一个文件里保持实际执行的顺序 */
function byFile<T>(cases: Map<string, T>): [string, T][] {
  const rank = (key: string) => {
    const index = ['unit', 'integration', 'contract'].findIndex((name) =>
      key.includes(`/${name}.`),
    );
    return index === -1 ? 3 : index;
  };
  return [...cases].sort(
    ([a], [b]) =>
      rank(a) - rank(b) ||
      (a.split(' > ')[0]! < b.split(' > ')[0]!
        ? -1
        : a.split(' > ')[0]! > b.split(' > ')[0]!
          ? 1
          : 0),
  );
}

ALL_RUNS.forEach((run, index) => {
  const outcome = report.outcomes.get(run.id)!;
  console.log(`${scenes[index]} ${run.mutant ? `错误的实现：${run.title}` : run.title}`);
  if (run.mutant) console.log(`   用户会看到：${run.mutant.symptom}`);
  for (const error of outcome.moduleErrors)
    console.log(`   测试文件没能运行：${error.split('\n')[0]}`);
  for (const [key, item] of byFile(outcome.cases)) {
    const mark = { passed: '✓', failed: '✗', skipped: '-', started: '…' }[item.state];
    // 在正确实现上就没通过的测试，它在别的运行里失败也说明不了什么
    const note = valid.has(key) || run.id === 'correct' ? '' : '（正确实现上就没通过，不算）';
    console.log(`   ${mark} ${key.replace(/^tests\//, '')}${note}`);
  }
  const failed = [...outcome.cases].some(
    ([key, item]) => valid.has(key) && item.state === 'failed',
  );
  if (run.mutant) console.log(`   → ${failed ? '发现了这个错误' : '没有发现这个错误'}`);
  else if (run.order !== 'normal')
    console.log(`   → ${failed ? '换了顺序就失败：测试之间互相影响' : '换了顺序也全部通过'}`);
  console.log('');
});
