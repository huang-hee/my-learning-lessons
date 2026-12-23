/** 例题的估算：200 家租户共用一个 Agent 运行服务 */

// #region capacity
const tenants = 200;
const usersPerTenant = 50;
const runsPerUserPerDay = 20;
const peakFactor = 4;
/** 一次运行真正在干活的时间：请求模型、执行工具 */
const busySeconds = 20;
/** 一成的运行要等人确认，平均等 10 分钟 */
const waitingShare = 0.1;
const waitingSeconds = 600;
const eventsPerRun = 300;
const bytesPerEvent = 250;
const inputTokens = 18_000;
const outputTokens = 2000;

const runsPerDay = tenants * usersPerTenant * runsPerUserPerDay;
const peakPerSecond = (runsPerDay / (8 * 3600)) * peakFactor;
/** 在途数 = 每秒来多少 × 每个待多久 */
const busy = peakPerSecond * busySeconds;
const waiting = peakPerSecond * waitingShare * waitingSeconds;
const eventsPerDay = runsPerDay * eventsPerRun;
const tokensPerMinute = peakPerSecond * 60 * (inputTokens + outputTokens);
/** 高峰时每秒产生多少条事件；攒 0.5 秒合成一次提交，每秒提交几次 */
const eventsPerSecond = peakPerSecond * eventsPerRun;
const commitsPerSecond = busy * 2;
/** 教学费率：每个 token 输入 2 微元、输出 8 微元，1 元 = 1,000,000 微元 */
const yuanPerDay = (runsPerDay * (inputTokens * 2 + outputTokens * 8)) / 1_000_000;
// #endregion capacity

console.log(`一天 ${runsPerDay} 次运行，高峰每秒 ${peakPerSecond.toFixed(1)} 次`);
console.log(`同时在干活的 ${busy.toFixed(0)} 个，同时在等人确认的 ${waiting.toFixed(0)} 个`);
console.log(
  `等确认的也占名额，要 ${(busy + waiting).toFixed(0)} 个；不占，要 ${busy.toFixed(0)} 个`,
);
console.log(
  `一天 ${eventsPerDay / 1e6} 百万条事件，${((eventsPerDay * bytesPerEvent) / 1e9).toFixed(0)} GB，` +
    `留 30 天 ${((eventsPerDay * bytesPerEvent * 30) / 1e12).toFixed(2)} TB`,
);
console.log(
  `高峰每秒 ${eventsPerSecond.toFixed(0)} 条事件，每条提交一次；` +
    `攒 0.5 秒再提交，每秒 ${commitsPerSecond.toFixed(0)} 次`,
);
console.log(
  `高峰每分钟 ${(tokensPerMinute / 1e6).toFixed(0)} 百万 token，每天模型费用 ${yuanPerDay.toFixed(0)} 元`,
);
