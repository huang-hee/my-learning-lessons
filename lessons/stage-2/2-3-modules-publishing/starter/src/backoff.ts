/** 第 n 次重试（从 1 开始）之前等多少毫秒 */
export type Backoff = (retry: number) => number;

/** 指数退避：100、200、400……不超过 maxMs */
export function exponential({ baseMs = 100, maxMs = 10_000 } = {}): Backoff {
  return (retry) => Math.min(maxMs, baseMs * 2 ** (retry - 1));
}

/** 固定间隔 */
export function constant(ms: number): Backoff {
  return () => ms;
}
