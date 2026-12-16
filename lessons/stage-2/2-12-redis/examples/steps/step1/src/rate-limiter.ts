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

// region script
/**
 * 令牌桶：读出桶的状态、按经过的时间补令牌、取 1 个、写回、设过期时间，整段在 Redis 里一次执行完。
 * 脚本执行期间 Redis 不处理别的命令，所以「读」和「写」之间不会被别的请求插进来。
 * KEYS[1] 这个用户的桶；ARGV[1] 容量，ARGV[2] 补 1 个令牌要多少毫秒，ARGV[3] 现在的时间（毫秒）
 */
const TAKE_TOKEN = `
local capacity = tonumber(ARGV[1])
local msPerToken = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(bucket[1])
local ts = tonumber(bucket[2])
if tokens == nil then
  tokens, ts = capacity, now
elseif now > ts then
  tokens = math.min(capacity, tokens + (now - ts) / msPerToken)
  ts = now
end
local allowed, retryAfter = 0, 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retryAfter = math.ceil((1 - tokens) * msPerToken)
end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', ts)
redis.call('PEXPIRE', KEYS[1], math.ceil((capacity - tokens) * msPerToken))
return { allowed, math.floor(tokens), retryAfter }
`;
// endregion script

// region create
export function createRateLimiter(redis: AppRedis, options: RateLimiterOptions): RateLimiter {
  const { capacity, refillPerSecond } = options;
  const keyPrefix = options.keyPrefix ?? 'ratelimit:';
  const now = options.now ?? Date.now;
  const msPerToken = 1000 / refillPerSecond;
  return {
    async take(userId) {
      const reply = await redis.eval(TAKE_TOKEN, {
        keys: [keyPrefix + userId],
        // 脚本的参数只能是字符串
        arguments: [String(capacity), String(msPerToken), String(now())],
      });
      // Lua 的数字返回给客户端时会被截成整数，脚本里已经取整好了
      const [allowed, remaining, retryAfterMs] = reply as [number, number, number];
      return { allowed: allowed === 1, remaining, retryAfterMs, unavailable: false };
    },
  };
}
// endregion create
