// 分桶估算的 P95 准不准；和 2.2 用的 perf_hooks 直方图有什么不同；为什么 P95 不能求平均。
// 在课程目录 lessons/stage-2/2-15-observability 下运行：node examples/percentiles.ts

import { createHistogram } from 'node:perf_hooks';
import { createRegistry } from '../solution/src/metrics.ts';

/** 固定种子的伪随机数：每次运行结果一样 */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

/** 模拟 n 次请求的耗时（秒）：大多数在 base 附近，少数慢很多 */
function latencies(n: number, base: number, seed: number): number[] {
  const next = random(seed);
  return Array.from({ length: n }, () => base * (0.5 + next()) * (next() < 0.06 ? 6 : 1));
}

const exact = (values: number[], q: number) =>
  [...values].sort((a, b) => a - b)[Math.ceil(q * values.length) - 1]!;

// region buckets
const samples = latencies(1000, 0.4, 1);
const registry = createRegistry();
const coarse = registry.histogram('coarse_seconds', '粗的桶', [0.5, 1, 5]);
const fine = registry.histogram('fine_seconds', '细的桶', [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5]);
for (const value of samples) {
  coarse.observe(value);
  fine.observe(value);
}
console.log('① 1000 次请求的 P95（秒）');
console.log(`   排序后直接取：${exact(samples, 0.95).toFixed(3)}`);
console.log(`   桶 [0.5, 1, 5]：${coarse.quantile(0.95).toFixed(3)}`);
console.log(`   桶 [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5]：${fine.quantile(0.95).toFixed(3)}`);
// endregion buckets

// region perf-hooks
// perf_hooks 的直方图：只收正整数，按精度自动分很细的桶，分位数很准，但只能在这个进程里读
const precise = createHistogram();
for (const value of samples) precise.record(Math.max(1, Math.round(value * 1e6))); // 换成微秒
console.log(`② perf_hooks 直方图（记成微秒）：P95 = ${(precise.percentile(95) / 1e6).toFixed(3)}`);
try {
  precise.record(0.4);
} catch (error) {
  console.log(`   record(0.4)：${(error as NodeJS.ErrnoException).code}，只收整数`);
}
// endregion perf-hooks

// region merge
// 两台实例：A 处理了 900 次、都很快；B 处理了 100 次、都很慢
const a = latencies(900, 0.2, 2);
const b = latencies(100, 2, 3);
const buckets = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5];
const fleet = createRegistry().histogram('fleet_seconds', '两台合起来', buckets);
for (const value of [...a, ...b]) fleet.observe(value); // 监控系统把两台的桶计数相加，就是这个效果
const average = (exact(a, 0.95) + exact(b, 0.95)) / 2;
console.log('③ 两台实例合起来的 P95（秒）');
console.log(
  `   A 的 P95 ${exact(a, 0.95).toFixed(3)}，B 的 P95 ${exact(b, 0.95).toFixed(3)}，两者求平均：${average.toFixed(3)}`,
);
console.log(`   把桶计数相加再估算：${fleet.quantile(0.95).toFixed(3)}`);
console.log(`   所有请求排序后直接取：${exact([...a, ...b], 0.95).toFixed(3)}`);
// endregion merge
