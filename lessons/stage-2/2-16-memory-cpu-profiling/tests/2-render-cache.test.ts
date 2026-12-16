import { test } from 'vitest';
import type * as MarkdownModule from '../solution/src/markdown.ts';
import type * as RenderModule from '../solution/src/render.ts';
import { checkAll, targetFile } from './support.ts';

const { renderMessage } = (await import(targetFile('render.ts'))) as typeof RenderModule;
const { renderCount } = (await import(targetFile('markdown.ts'))) as typeof MarkdownModule;

/** 依次打开这些消息，返回其中真的重新渲染了几次（没命中缓存） */
function open(ids: string[]): number {
  const before = renderCount();
  for (const id of ids) renderMessage(id);
  return renderCount() - before;
}

/** 固定种子的伪随机数 */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

test('渲染缓存有上限：几千条不同的消息过一遍后，最早的已被挤出；常用的消息仍有七成以上命中', () => {
  const problems: string[] = [];
  // 5000 条不同的消息各打开一次，再回头打开最早的 100 条
  const many = Array.from({ length: 5000 }, (_, i) => `msg_${200_000 + i}`);
  open(many);
  const again = open(many.slice(0, 100));
  if (again === 0) {
    problems.push(
      '5000 条不同的消息各打开一次之后，最早的 100 条还全在缓存里：缓存没有上限，打开过的消息永远不会被清掉',
    );
  }
  // 八成请求落在 100 条常用消息上，两成是从没打开过的
  const next = random(7);
  const workload = Array.from({ length: 5000 }, (_, i) =>
    next() < 0.8 ? `msg_${300_000 + Math.floor(next() * 100)}` : `msg_${400_000 + i}`,
  );
  open(workload.slice(0, 500)); // 先热身
  const misses = open(workload.slice(500));
  const hitRate = 1 - misses / 4500;
  if (hitRate < 0.7) {
    problems.push(
      `常用的 100 条消息占八成请求时，命中率只有 ${(hitRate * 100).toFixed(0)}%（4500 次里重新渲染了 ${misses} 次）：缓存太小，或者常用的也被挤出去了`,
    );
  }
  checkAll(problems, '缓存的条数有上限；常用消息的命中率不低于 70%');
});
