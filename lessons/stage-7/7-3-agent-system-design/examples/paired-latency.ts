/** 两个分支并行时，整批的 p95 要先按请求算，不能拿两个分支的 p95 去凑 */

// #region paired
interface Sample {
  policy: number;
  exception: number;
  /** 同一个问题交给一个流程，一次写完 */
  single: number;
}
const samples: Sample[] = [
  ...Array.from({ length: 36 }, () => ({ policy: 300, exception: 400, single: 750 })),
  ...Array.from({ length: 2 }, () => ({ policy: 1900, exception: 400, single: 1900 })),
  ...Array.from({ length: 2 }, () => ({ policy: 300, exception: 2300, single: 1900 })),
];
const others = 600; // 入口 200，汇总和核对 400

/** 最近秩：排好序，取第 ⌈0.95 × n⌉ 个 */
function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}
const wrong =
  others + Math.max(p95(samples.map((s) => s.policy)), p95(samples.map((s) => s.exception)));
const right = p95(samples.map((s) => others + Math.max(s.policy, s.exception)));
const serial = p95(samples.map((s) => others + s.policy + s.exception));
// #endregion paired

console.log(`拿两个分支的 p95 取较大的：${wrong} 毫秒`);
console.log(`每个请求先取较慢的一支，再求 p95：${right} 毫秒`);
console.log(`两个分支一前一后：${serial} 毫秒`);
console.log(`不拆，一个流程做完：${p95(samples.map((s) => others + s.single))} 毫秒`);
const cost = (input: number, output: number) => input * 2 + output * 8;
console.log(
  `费用：一次生成 ${cost(2200, 400)} 微元，两个分支加汇总 ` +
    `${cost(1000, 200) + cost(1500, 300) + cost(800, 100)} 微元`,
);
