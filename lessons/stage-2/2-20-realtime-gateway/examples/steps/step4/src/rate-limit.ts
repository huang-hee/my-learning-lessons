// 限频：令牌桶。桶里最多装 perSecond 个令牌，按时间匀速补，每条消息用掉一个；取不到就是发得太频繁。

export interface RateLimit {
  /** 用掉一个令牌；没有了返回 false */
  take(): boolean;
}

export function createRateLimit(perSecond: number, now = () => performance.now()): RateLimit {
  let tokens = perSecond;
  let updatedAt = now();
  return {
    take() {
      const at = now();
      tokens = Math.min(perSecond, tokens + ((at - updatedAt) / 1000) * perSecond);
      updatedAt = at;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}
