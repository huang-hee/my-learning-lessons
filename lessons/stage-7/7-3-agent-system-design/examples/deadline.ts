/** 期限 2.6 秒，后面还有 400 毫秒的核对，回复用户再留 200 毫秒：生成最晚停在哪 */

// #region deadline
const deadline = 2600;
const before = 200; // 认人、检索
const verify = 400; // 回读、核对
const reply = 200; // 存下去向、把结论送到页面

/** 40 次请求里，生成各用了多少毫秒 */
const samples = [...Array.from({ length: 36 }, () => 750), 1900, 1900, 1900, 1900];

function plan(title: string, stopAt: number): void {
  const onTime = samples.filter((ms) => before + ms <= stopAt).length;
  const last = stopAt + verify + reply;
  console.log(`${title}：生成最晚停在 ${stopAt} 毫秒`);
  console.log(`  最晚 ${last} 毫秒回复，${last > deadline ? '超出期限' : '在期限内'}`);
  console.log(`  ${onTime}/40 个答完（${(onTime / 40) * 100}%）`);
}
// #endregion deadline

plan('凭感觉留 200 毫秒', deadline - 200);
plan('从期限往回减', deadline - reply - verify);

console.log('\n期限挪一点，按时答完的比例');
for (const limit of [2500, 2600, 2700]) {
  const share = samples.filter((ms) => before + ms <= limit - reply - verify).length / 40;
  console.log(`  期限 ${limit} 毫秒：${share * 100}%`);
}

// #region propagate
/** 期限是一个时刻，一路往下传。每一步动手之前先算自己还剩多少 */
function answer(waited: number, generateMs: number): string {
  let now = waited;
  const stopAt = deadline - reply;
  now += before;
  const room = stopAt - verify - now;
  if (room < 750) return `检索完只剩 ${room} 毫秒，不够写，不请求模型，转到后台`;
  if (generateMs > room) return `生成到第 ${now + room} 毫秒还没写完，转到后台`;
  now += generateMs + verify + reply;
  return `第 ${now} 毫秒给出回答`;
}
// #endregion propagate

console.log('\n排队也算在期限里');
for (const [waited, generateMs] of [
  [0, 1900],
  [0, 750],
  [900, 750],
  [900, 1900],
  [1500, 750],
] as const) {
  console.log(`  排队 ${waited}，生成要 ${generateMs}：${answer(waited, generateMs)}`);
}
