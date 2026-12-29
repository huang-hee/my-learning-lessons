import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Document } from './types.ts';

/** 问题里相邻两个字在原文出现多少次。纯计算，一篇要零点几毫秒 */
export function score(text: string, question: string): number {
  let total = 0;
  for (let index = 0; index + 1 < question.length; index += 1) {
    const pair = question.slice(index, index + 2);
    for (let at = text.indexOf(pair); at !== -1; at = text.indexOf(pair, at + 1)) total += 1;
  }
  return total;
}

/** 连续占用主线程不超过这么久 */
const SLICE_MS = 10;

// #region search
/** 给所有文档打分，返回最高的三篇的编号，同分的按原来的顺序 */
export async function search(documents: readonly Document[], question: string): Promise<string[]> {
  const scored: { id: string; score: number }[] = [];
  let sliceStart = performance.now();
  for (const { id, text } of documents) {
    scored.push({ id, score: score(text, question) });
    if (performance.now() - sliceStart > SLICE_MS) {
      await nextTurn();
      sliceStart = performance.now();
    }
  }
  return scored
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
    .map(({ id }) => id);
}
// #endregion search
