// 服务端重启时，所有客户端在同一刻断线。比较不加抖动和加抖动时，它们各自在什么时刻发起重连。
// 在课程目录 lessons/stage-1/1-5-websocket-reconnect 下运行：node examples/backoff.ts

const BASE = 500;
const MAX = 30_000;

// region backoff
/** 不加抖动：每个客户端算出来的间隔都一样 */
const plain = (attempt: number) => Math.min(MAX, BASE * 2 ** attempt);
/** 加抖动（full jitter）：在 0 到上面那个值之间随机取 */
const jittered = (attempt: number) => Math.random() * plain(attempt);
// endregion backoff

// region simulate
/** 每个客户端前 4 次重连的时刻（毫秒，假设每次都没连上） */
function schedule(delay: (attempt: number) => number): number[] {
  let at = 0;
  return Array.from({ length: 4 }, (_, attempt) => Math.round((at += delay(attempt))));
}

for (const [name, delay] of [
  ['不加抖动', plain],
  ['加抖动', jittered],
] as const) {
  console.log(`${name}：5 个客户端前 4 次重连的时刻（毫秒）`);
  for (let client = 1; client <= 5; client += 1) {
    console.log(`   客户端 ${client}：${schedule(delay).join('、')}`);
  }
}
// endregion simulate
