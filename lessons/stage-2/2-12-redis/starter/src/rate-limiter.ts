import type { AppRedis } from './redis.ts';

// region options
export interface RateLimiterOptions {
  /** 桶最多装几个令牌：一口气最多能发几个请求 */
  capacity: number;
  /** 每秒补回几个令牌：长期来看每秒最多放行几个请求 */
  refillPerSecond: number;
  /** Redis 没能及时给出结果时怎么办：allow 放行，deny 拒绝 */
  whenUnavailable: 'allow' | 'deny';
  /** 最多等 Redis 多少毫秒，默认 200 */
  timeoutMs?: number;
  /** 键名前缀，默认 ratelimit:，每个用户一个键 */
  keyPrefix?: string;
  /** 当前时间（毫秒），默认 Date.now；判题和示例传入假时钟 */
  now?: () => number;
}

export interface TakeResult {
  allowed: boolean;
  /** 这次之后桶里还剩几个完整的令牌 */
  remaining: number;
  /** 被拒绝时，还要等多少毫秒才攒够 1 个令牌；放行时为 0 */
  retryAfterMs: number;
  /** true 表示 Redis 不可用，allowed 来自 whenUnavailable 配置 */
  unavailable: boolean;
}

export interface RateLimiter {
  /** 给这个用户取 1 个令牌 */
  take(userId: string): Promise<TakeResult>;
}
// endregion options

// region create
export function createRateLimiter(redis: AppRedis, options: RateLimiterOptions): RateLimiter {
  const { capacity, refillPerSecond } = options;
  const keyPrefix = options.keyPrefix ?? 'ratelimit:';
  const now = options.now ?? Date.now;
  const msPerToken = 1000 / refillPerSecond;
  return {
    async take(userId) {
      const key = keyPrefix + userId;
      const at = now();
      // 第一步：读出桶里现在有几个令牌、上次是什么时候算的
      const [storedTokens, storedAt] = await redis.hmGet(key, ['tokens', 'ts']);
      let tokens = storedTokens == null ? capacity : Number(storedTokens);
      let ts = storedAt == null ? at : Number(storedAt);
      // 第二步：按经过的时间补令牌，再试着取 1 个
      if (at > ts) {
        tokens = Math.min(capacity, tokens + (at - ts) / msPerToken);
        ts = at;
      }
      let allowed = false;
      let retryAfterMs = 0;
      if (tokens >= 1) {
        tokens -= 1;
        allowed = true;
      } else {
        retryAfterMs = Math.ceil((1 - tokens) * msPerToken);
      }
      // 第三步：把算好的结果写回去
      await redis.hSet(key, { tokens: String(tokens), ts: String(ts) });
      return { allowed, remaining: Math.floor(tokens), retryAfterMs, unavailable: false };
    },
  };
}
// endregion create
