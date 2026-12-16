// 工作文件：计算两段文本有多相似。字数多时很慢，正好用来演示把计算挪出主线程。

import { serveTasks } from './worker-runtime.ts';

export interface SimilarityInput {
  a: string;
  b: string;
}

// region similarity
/** 编辑距离：把 a 改成 b 至少要增、删、改几个字。两段各 n 个字时要算 n × n 次 */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** 相似度：1 表示完全相同，0 表示完全不同 */
export function handle({ a, b }: SimilarityInput): number {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 1 : 1 - editDistance(a, b) / longest;
}
// endregion similarity

serveTasks(handle);
