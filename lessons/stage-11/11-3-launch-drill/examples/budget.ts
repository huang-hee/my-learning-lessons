// 错误预算：目标是 99.5%，30 天里允许坏掉多少
// region budget
const target = 0.995;
const requestsPerDay = 20_000;
const budget = requestsPerDay * 30 * (1 - target);
console.log(`30 天 ${requestsPerDay * 30} 个请求，可以失败 ${Math.round(budget)} 个`);

const perMinute = requestsPerDay / (24 * 60);
const incidents = [
  ['全切到坏版本，15 分钟后切回', 1, 15],
  ['先放 10%，15 分钟后切回', 0.1, 15],
  ['先放 10%，2 分钟后自动切回', 0.1, 2],
] as const;
for (const [name, share, minutes] of incidents) {
  const failed = perMinute * share * minutes;
  const used = ((failed / budget) * 100).toFixed(2);
  console.log(`${name}：失败约 ${failed.toFixed(1)} 个，用掉 ${used}%`);
}
// endregion budget

// region burn
for (const errorRate of [0.005, 0.05, 0.5]) {
  const burn = errorRate / (1 - target);
  console.log(
    `失败率 ${errorRate * 100}%：消耗速度 ${burn.toFixed(0)} 倍，${(30 / burn).toFixed(1)} 天用完`,
  );
}
// endregion burn
