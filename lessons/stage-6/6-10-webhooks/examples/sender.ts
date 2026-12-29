// 发送方：哪些结果要重试、隔多久、什么时候放弃。时钟和随机数都是假的，一秒跑完一天
type Response = { status: number; retryAfter?: number } | 'timeout';

// #region decide
/** 等多久再试（秒）；null 表示不再试 */
function nextDelay(response: Response, attempt: number, random: () => number): number | null {
  if (attempt >= SCHEDULE.length + 1) return null;
  const base = SCHEDULE[attempt - 1] as number;
  const jittered = Math.round(base * (0.5 + random())); // 0.5～1.5 倍
  if (response === 'timeout') return jittered;
  const { status, retryAfter = 0 } = response;
  if (status === 429 || status === 503) return Math.max(jittered, retryAfter);
  if (status >= 500 || status === 408) return jittered;
  return null; // 其余 4xx：原样再发一百遍也是这个结果
}
// #endregion decide

// #region schedule
const SCHEDULE = [10, 60, 300, 1800, 7200, 21600]; // 秒：10 秒、1 分、5 分、半小时、2 小时、6 小时
// #endregion schedule

// #region deliver
function deliver(name: string, responses: Response[], random: () => number) {
  let seconds = 0;
  for (let attempt = 1; ; attempt += 1) {
    const response = responses[Math.min(attempt, responses.length) - 1] as Response;
    const text = response === 'timeout' ? '超时' : String(response.status);
    const prefix = `${name}｜第 ${attempt} 次，${seconds} 秒：${text}`;
    if (response !== 'timeout' && response.status >= 200 && response.status < 300) {
      return console.log(`${prefix}，送达`);
    }
    const wait = nextDelay(response, attempt, random);
    if (wait === null) return console.log(`${prefix}，不再重试，进死信`);
    console.log(`${prefix}，${wait} 秒后再试`);
    seconds += wait;
  }
}
// #endregion deliver

const fixed = [0.2, 0.9, 0.5, 0.1, 0.7, 0.4];
let index = 0;
const random = () => fixed[index++ % fixed.length] as number;

deliver('接收方在重启', ['timeout', { status: 502 }, { status: 202 }], random);
deliver('接收方限流', [{ status: 429, retryAfter: 120 }, { status: 202 }], random);
deliver('签名不对', [{ status: 401 }], random);
deliver('接收方下线了', [{ status: 503 }], random);
