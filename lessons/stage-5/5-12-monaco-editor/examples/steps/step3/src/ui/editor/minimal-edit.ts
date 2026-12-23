import type { Model } from './json-tree.ts';
import { monaco } from './monaco.ts';

/** 把模型改成 next 需要替换的那一截：去掉两段文本开头和结尾相同的部分 */
export function minimalEdit(model: Model, next: string) {
  const now = model.getValue();
  const shorter = Math.min(now.length, next.length);
  let start = 0;
  while (start < shorter && now[start] === next[start]) start++;
  let tail = 0;
  while (tail < shorter - start && now.at(-1 - tail) === next.at(-1 - tail)) tail++;
  return {
    range: monaco.Range.fromPositions(
      model.getPositionAt(start),
      model.getPositionAt(now.length - tail),
    ),
    text: next.slice(start, next.length - tail),
  };
}
