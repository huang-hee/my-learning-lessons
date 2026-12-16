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

// region scripts
/** 键不存在才设置（NX），带过期时间（PX）；设置成功再给围栏令牌加 1。KEYS[1] 锁，KEYS[2] 围栏令牌 */
const ACQUIRE = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
  return redis.call('INCR', KEYS[2])
end
return 0
`;

/** 锁的值还是自己当初写进去的随机值，才删除。Redis 8.4 起可以用 DELEX key IFEQ value 代替 */
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;
// endregion scripts

// region acquire
/** 试着拿锁，拿不到立刻返回 null，不等待。ttlMs 是锁自动过期的时间：持有者崩溃了，锁也不会永远占着 */
export async function acquireLock(
  redis: AppRedis,
  name: string,
  options: { ttlMs: number },
): Promise<Lock | null> {
  const key = `lock:${name}`;
  // 每次拿锁一个新的随机值：释放时靠它认出「这是不是我的锁」
  const token = randomUUID();
  const fence = (await redis.eval(ACQUIRE, {
    keys: [key, `${key}:fence`],
    arguments: [token, String(options.ttlMs)],
  })) as number;
  if (fence === 0) return null;
  return {
    name,
    fence,
    async release() {
      const deleted = await redis.eval(RELEASE, { keys: [key], arguments: [token] });
      return deleted === 1;
    },
  };
}
// endregion acquire
