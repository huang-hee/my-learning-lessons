// 按滚动位置找第几条：逐条累加和「前缀和 + 二分查找」各要多久。
// 在课程目录 lessons/stage-1/1-12-long-chat-performance 下运行：node examples/find-index.mjs

import { createHeights } from '../solution/src/heights.ts';

// region linear
/** 逐条累加：从第一条开始加高度，加到超过 offset 为止 */
function indexAtLinear(sizes, offset) {
  let top = 0;
  for (let index = 0; index < sizes.length; index += 1) {
    top += sizes[index];
    if (top > offset) return index;
  }
  return sizes.length - 1;
}
// endregion linear

function time(run, times) {
  const started = performance.now();
  for (let i = 0; i < times; i += 1) run(i);
  return ((performance.now() - started) / times) * 1000; // 微秒
}

for (const count of [10_000, 100_000, 1_000_000]) {
  const sizes = Array.from({ length: count }, (_, index) => 40 + ((index * 37) % 160));
  const heights = createHeights(count, 80);
  sizes.forEach((size, index) => heights.set(index, size));
  const total = heights.total();
  const offsets = Array.from({ length: 1000 }, (_, i) =>
    Math.floor((((i * 7919) % 1000) / 1000) * total),
  );
  heights.indexAt(total - 1); // 先把前缀和算好，只比较查找
  const linear = time((i) => indexAtLinear(sizes, offsets[i % 1000]), 200);
  const binary = time((i) => heights.indexAt(offsets[i % 1000]), 100_000);
  console.log(
    `${String(count).padStart(9)} 条：逐条累加每次 ${linear.toFixed(1)} 微秒，二分查找每次 ${binary.toFixed(2)} 微秒`,
  );
}
