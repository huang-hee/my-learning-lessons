import { test } from 'vitest';
import type * as MessagesModule from '../solution/src/messages.ts';
import type * as TokensModule from '../solution/src/tokens.ts';
import { check, targetFile } from './support.ts';

const { countTokens, fitToContext } = (await import(
  targetFile('tokens.ts')
)) as typeof TokensModule;
const { getHistory } = (await import(targetFile('messages.ts'))) as typeof MessagesModule;

/** 跑几次取最快的一次：机器忙的时候，慢的那几次是被别的进程抢了 CPU，不是代码本身慢 */
function fastest(times: number, work: () => void): number {
  let best = Infinity;
  for (let i = 0; i < times; i += 1) {
    const start = performance.now();
    work();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

test('截断 600 条历史的耗时，不超过把每条消息各数一遍 token 的 20 倍', () => {
  const history = getHistory(600);
  const total = history.reduce((sum, m) => sum + countTokens(m.content), 0);
  const max = Math.floor(total / 2); // 要丢掉大约一半
  // 两边交替测，机器忙闲对两边的影响差不多
  let once = Infinity;
  let fit = Infinity;
  for (let round = 0; round < 3; round += 1) {
    once = Math.min(
      once,
      fastest(10, () => history.forEach((m) => countTokens(m.content))),
    );
    fit = Math.min(
      fit,
      fastest(2, () => fitToContext(history, max)),
    );
  }
  const ratio = fit / once;
  check(
    ratio <= 20,
    `截断上下文花的时间是「每条各数一遍」的 ${ratio.toFixed(0)} 倍：每丢一条就把剩下的全部重新数了一遍，消息越多越慢。`,
    '不超过 20 倍（每条只数一次时大约 1～3 倍）',
    `每条各数一遍 ${once.toFixed(2)} 毫秒，截断一次 ${fit.toFixed(2)} 毫秒`,
  );
});
