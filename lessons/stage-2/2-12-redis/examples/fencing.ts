// node examples/fencing.ts：锁过期了，持有者还以为自己拿着锁；围栏令牌让共享资源认出它
import { once } from 'node:events';
import { acquireLock } from '../solution/src/lock.ts';
import { createRedis } from '../solution/src/redis.ts';
import { sleep, startExampleRedis } from './support.ts';

const redis = await startExampleRedis();
const client = createRedis(redis.url);
if (!client.isReady) await once(client, 'ready');

// region storage
/**
 * 共享资源：一份会话标题。写入时带上围栏令牌，比已经见过的小就拒绝。
 * 真实场景里它是数据库的一行：UPDATE … SET title = $1, fence = $2 WHERE id = $3 AND fence < $2
 */
const WRITE_IF_NEWER = `
local seen = tonumber(redis.call('HGET', KEYS[1], 'fence') or '0')
if tonumber(ARGV[1]) <= seen then return 0 end
redis.call('HSET', KEYS[1], 'fence', ARGV[1], 'title', ARGV[2])
return 1
`;
const write = async (fence: number, title: string) =>
  (await client.eval(WRITE_IF_NEWER, {
    keys: ['title:ses_1'],
    arguments: [String(fence), title],
  })) === 1
    ? '写入成功'
    : '被拒绝：令牌比见过的小';
// endregion storage

// region pause
const a = (await acquireLock(client, 'ses_1', { ttlMs: 100 }))!;
console.log(`① A 拿到锁，围栏令牌 ${a.fence}，锁 100 毫秒后过期`);
console.log('② A 卡住了 200 毫秒（垃圾回收、CPU 被抢、网络慢都可能）');
await sleep(200);
const b = (await acquireLock(client, 'ses_1', { ttlMs: 10_000 }))!;
console.log(`③ 锁已过期，B 拿到锁，围栏令牌 ${b.fence}`);
console.log(`④ B 写入标题「B 的标题」：${await write(b.fence, 'B 的标题')}`);
console.log(`⑤ A 醒来，以为自己还拿着锁，写入「A 的标题」：${await write(a.fence, 'A 的标题')}`);
console.log(`⑥ A 释放锁：${(await a.release()) ? '删掉了' : '没删，锁已经不是 A 的了'}`);
console.log(`   最后的标题：${await client.hGet('title:ses_1', 'title')}`);
// endregion pause

client.destroy();
await redis.close();
