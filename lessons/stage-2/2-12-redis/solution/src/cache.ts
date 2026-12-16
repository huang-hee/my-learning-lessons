import type { AppRedis } from './redis.ts';

// region options
export interface CacheOptions {
  /** 缓存多久（毫秒）。实际过期时间在 90%～100% 之间随机，免得一批键同时过期 */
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
  /** 正在回源的键：同一个进程里，同一个键同时只回源一次，其余的请求等同一个结果 */
  const loading = new Map<string, Promise<unknown>>();

  async function loadAndStore<T>(key: string, load: () => Promise<T>): Promise<T> {
    try {
      const value = await load();
      // null 也存：「查无此项」同样是结果，不存的话每次都会打到数据库上（缓存穿透）
      const ttl = options.ttlMs - Math.floor(Math.random() * options.ttlMs * 0.1);
      await redis.set(key, JSON.stringify(value), { expiration: { type: 'PX', value: ttl } });
      return value;
    } finally {
      // 成功、失败都要删掉：失败时留着，后面的请求会一直拿到这次的错误
      loading.delete(key);
    }
  }

  return {
    async getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
      const fullKey = keyPrefix + key;
      const cached = await redis.get(fullKey);
      if (cached !== null) return JSON.parse(cached) as T;
      // 查缓存和这里之间没有 await：先到的请求放进 loading，后到的一定能看到它
      let pending = loading.get(fullKey) as Promise<T> | undefined;
      if (pending === undefined) {
        pending = loadAndStore(fullKey, load);
        loading.set(fullKey, pending);
      }
      return pending;
    },
  };
}
// endregion create
