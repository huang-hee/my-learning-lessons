// node examples/window-edge.ts：三种限流算法在窗口边界上的表现（纯计算，不用 Redis）
// 规则都是「每秒最多 10 个」。第 0.9 秒来了 10 个请求，第 1.0 秒又来了 10 个。

// region algorithms
type Limiter = (at: number) => boolean;

/** 固定窗口：按整秒分段，每段一个计数器 */
function fixedWindow(limit: number, windowMs: number): Limiter {
  const counts = new Map<number, number>();
  return (at) => {
    const window = Math.floor(at / windowMs);
    const count = counts.get(window) ?? 0;
    if (count >= limit) return false;
    counts.set(window, count + 1);
    return true;
  };
}

/** 滑动窗口（日志）：记下每次放行的时间，只数最近 windowMs 内的 */
function slidingLog(limit: number, windowMs: number): Limiter {
  const log: number[] = [];
  return (at) => {
    while (log.length > 0 && log[0]! <= at - windowMs) log.shift();
    if (log.length >= limit) return false;
    log.push(at);
    return true;
  };
}

/** 令牌桶：容量 capacity，每秒补 refillPerSecond 个 */
function tokenBucket(capacity: number, refillPerSecond: number): Limiter {
  let tokens = capacity;
  let last = 0;
  return (at) => {
    tokens = Math.min(capacity, tokens + ((at - last) / 1000) * refillPerSecond);
    last = at;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}
// endregion algorithms

// region run
const arrivals = [...Array<number>(10).fill(900), ...Array<number>(10).fill(1000)];
const limiters: [string, Limiter][] = [
  ['固定窗口', fixedWindow(10, 1000)],
  ['滑动窗口', slidingLog(10, 1000)],
  ['令牌桶  ', tokenBucket(10, 10)],
];
for (const [name, allow] of limiters) {
  const passed = arrivals.map((at) => allow(at));
  const early = passed.slice(0, 10).filter(Boolean).length;
  const late = passed.slice(10).filter(Boolean).length;
  console.log(
    `${name}：第 0.9 秒放行 ${early} 个，第 1.0 秒放行 ${late} 个，0.1 秒内共 ${early + late} 个`,
  );
}
// endregion run
