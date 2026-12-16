import { randomUUID } from 'node:crypto';
import type { AppRedis } from './redis.ts';

// region lock
export interface Lock {
  readonly name: string;
  /** 围栏令牌：每次有人拿到这把锁都比上一次大。写共享资源时带上它，资源方拒绝比见过的还小的 */
  readonly fence: number;
  /** 释放锁。锁已经过期、或已经被别人拿走时返回 false，不会删掉别人的锁 */
  release(): Promise<boolean>;
}
// endregion lock

// region acquire
/** 试着拿锁，拿不到立刻返回 null，不等待。ttlMs 是锁自动过期的时间：持有者崩溃了，锁也不会永远占着 */
export async function acquireLock(
  redis: AppRedis,
  name: string,
  options: { ttlMs: number },
): Promise<Lock | null> {
  const key = `lock:${name}`;
  // 键不存在才设置（NX），带过期时间（PX）：「有没有人占着」和「占上」一步完成
  const ok = await redis.set(key, randomUUID(), {
    condition: 'NX',
    expiration: { type: 'PX', value: options.ttlMs },
  });
  if (ok === null) return null;
  const fence = await redis.incr(`${key}:fence`);
  return {
    name,
    fence,
    async release() {
      return (await redis.del(key)) === 1;
    },
  };
}
// endregion acquire
