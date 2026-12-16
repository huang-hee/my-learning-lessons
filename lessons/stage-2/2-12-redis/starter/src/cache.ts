import type { AppRedis } from './redis.ts';

// region options
export interface CacheOptions {
  /** 缓存多久（毫秒） */
  ttlMs: number;
  /** 键名前缀，默认 cache: */
  keyPrefix?: string;
}

export interface Cache {
  /** 缓存里有就直接返回；没有就调用 load 回源，结果写进缓存。load 的结果要能转成 JSON */
  getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T>;
}
// endregion options

// region create
export function createCache(redis: AppRedis, options: CacheOptions): Cache {
  const keyPrefix = options.keyPrefix ?? 'cache:';
  return {
    async getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
      const fullKey = keyPrefix + key;
      const cached = await redis.get(fullKey);
      if (cached !== null) return JSON.parse(cached) as T;
      const value = await load();
      await redis.set(fullKey, JSON.stringify(value), {
        expiration: { type: 'PX', value: options.ttlMs },
      });
      return value;
    },
  };
}
// endregion create
