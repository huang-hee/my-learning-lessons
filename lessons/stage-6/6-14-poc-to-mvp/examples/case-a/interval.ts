// 样本里 90% 可用时，真实可用率大概在什么范围

// #region interval
/** Wilson 区间：把样本里的比例换成真实比例的大致范围，95% 的把握 */
function range(usable: number, total: number): [low: number, high: number] {
  const z = 1.96;
  const rate = usable / total;
  const spread = 1 + z ** 2 / total;
  const center = (rate + z ** 2 / (2 * total)) / spread;
  const half = (z * Math.sqrt((rate * (1 - rate)) / total + z ** 2 / (4 * total ** 2))) / spread;
  return [center - half, center + half];
}

/** 试了 total 次一次都没发生，真实概率最高可能是多少，95% 的把握 */
function ceilingWhenZero(total: number): number {
  return 1 - 0.05 ** (1 / total);
}
// #endregion interval

const percent = (value: number) => `${(100 * value).toFixed(1)}%`;

console.log('样本里 90% 可用');
for (const total of [20, 40, 100, 200, 400]) {
  const [low, high] = range(total * 0.9, total);
  const width = (100 * (high - low)).toFixed(0);
  console.log(`  ${total * 0.9}/${total}：${percent(low)}～${percent(high)}，宽 ${width} 个百分点`);
}
console.log('试了若干次，泄露 0 次');
for (const total of [20, 60, 300, 3000]) {
  console.log(`  ${total} 次：真实概率仍可能高到 ${percent(ceilingWhenZero(total))}`);
}
