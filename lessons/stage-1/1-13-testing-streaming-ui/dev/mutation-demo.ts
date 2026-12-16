import { join } from 'node:path';
import { IMPLEMENTATIONS, runLearnerTests, validCases } from './learner-runner.ts';

/**
 * pnpm lesson demo 1.13：把测试在正确实现和 6 个错误实现上各跑一遍，一幕一种实现，
 * 看哪个测试发现了哪种错误。不加 --mine 时跑参考答案的测试，加了跑 workspace/1.13 里自己写的。
 */
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const scenes = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];

console.log('正在把测试在 7 种实现上各跑一遍……\n');
const report = await runLearnerTests(target, { cleanupOnSignal: true });
if (report.kind !== 'finished') {
  console.log(
    report.kind === 'timeout'
      ? `测试超过 ${report.timeoutMs / 1000} 秒还没跑完，已强制结束：多半有死循环`
      : `测试工具没能跑完：\n${report.output.trim().split('\n').slice(-10).join('\n')}`,
  );
  process.exitCode = 1;
}
const valid = validCases(report);

IMPLEMENTATIONS.forEach((implementation, index) => {
  const outcome = report.outcomes.get(implementation.id)!;
  const title = implementation.mutant
    ? `错误的实现：${implementation.title}`
    : implementation.title;
  console.log(`${scenes[index]} ${title}`);
  if (implementation.mutant) console.log(`   用户会看到：${implementation.mutant.symptom}`);
  for (const error of outcome.moduleErrors)
    console.log(`   测试文件没能运行：${error.split('\n')[0]}`);
  for (const [key, item] of outcome.cases) {
    const mark = { passed: '✓', failed: '✗', skipped: '-', started: '…' }[item.state];
    // 在正确实现上就没通过的测试，它在错误实现上失败也说明不了什么
    const note = valid.has(key) || !implementation.mutant ? '' : '（正确实现上就没通过，不算）';
    console.log(`   ${mark} ${item.name}${note}`);
  }
  if (implementation.mutant) {
    const caught = [...outcome.cases].some(
      ([key, item]) => valid.has(key) && item.state === 'failed',
    );
    console.log(`   → ${caught ? '发现了这个错误' : '没有发现这个错误'}`);
  }
  console.log('');
});
