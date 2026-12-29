// 99.9% 在一个窗口里允许多少次失败，用掉一半意味着什么。node examples/error-budget.ts

// region budget
/** 窗口里允许失败的次数。先取整再用，免得 1 - 0.999 的浮点误差多出或少掉一次 */
function allowedFailures(target: number, requests: number): number {
  return Math.round((1 - target) * requests);
}

const days = 30;
const perDay = 10_000;

for (const target of [0.99, 0.999, 0.9999]) {
  const failures = allowedFailures(target, days * perDay);
  const minutes = (1 - target) * days * 24 * 60;
  console.log(
    `目标 ${target * 100}%：${days} 天 ${days * perDay} 次请求，允许失败 ${failures} 次；` +
      `整个服务停掉的话，允许 ${minutes.toFixed(1)} 分钟`,
  );
}
// endregion budget

// region burn-rate
const budget = allowedFailures(0.999, days * perDay);

/** 过了 day 天，用掉 failed 次。按这个速度，预算能不能撑到窗口结束 */
function report(day: number, failed: number): void {
  const used = failed / budget;
  // 燃烧速率：用掉的比例 ÷ 过去的时间比例。等于 1 时刚好在最后一天用完
  const burnRate = used / (day / days);
  const lastDay = days / burnRate;
  const ending = lastDay >= days ? '撑得到窗口结束' : `第 ${lastDay.toFixed(0)} 天用完`;
  console.log(
    `第 ${day} 天，失败 ${failed} 次：用掉 ${(used * 100).toFixed(0)}%，` +
      `燃烧速率 ${burnRate.toFixed(1)}，${ending}`,
  );
}

report(15, 150);
report(10, 150);
report(2, 150);
// endregion burn-rate
