// 连续几个窗口超标才回滚：少了会误报，多了会晚报
import { decide } from '../solution/src/decide.ts';
import type { Policy, Verdict } from '../solution/src/types.ts';

const policy: Policy = {
  windowMs: 1000,
  minRequests: 5,
  maxErrorRate: 0.05,
  maxTtftP95Ms: 500,
  breachWindows: 1,
  okWindows: Infinity,
};
// 每个字是一个窗口：。达标，×超标
const blip = '。。。×。。。。';
const outage = '。。。×××××';

// region rollback-at
function rollbackAt(line: string, breachWindows: number): string {
  const verdicts = [...line].map((mark): Verdict => (mark === '×' ? 'breach' : 'ok'));
  const at = verdicts.findIndex(
    (_, index) => decide(verdicts.slice(0, index + 1), { ...policy, breachWindows }) === 'rollback',
  );
  return at < 0 ? '不回滚' : `第 ${at + 1} 个窗口回滚`;
}
// endregion rollback-at

for (const [name, line] of [
  ['抖了一下', blip],
  ['真的坏了', outage],
] as const) {
  console.log(`${name} ${line}`);
  for (const count of [1, 2, 4]) console.log(`  连续 ${count} 个：${rollbackAt(line, count)}`);
}

// region chance
// 一个正常的版本，每个请求有 1% 的机会失败。窗口里 10 个请求，失败 1 个就是 10%，超过 5%
const oneWindow = 1 - 0.99 ** 10;
console.log(`正常版本，一个窗口碰巧超标的机会：${(oneWindow * 100).toFixed(1)}%`);
console.log(`连续两个都碰巧超标：${(oneWindow ** 2 * 100).toFixed(2)}%`);
// endregion chance
