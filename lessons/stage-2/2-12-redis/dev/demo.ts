// pnpm lesson demo 2.12：用你的 createRedis、限流器、缓存和锁跑五幕。每次运行起一个临时的 Redis，结束时清理。
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRedis } from '@mll/lesson-kit/services';
import type * as CacheModule from '../solution/src/cache.ts';
import type * as LockModule from '../solution/src/lock.ts';
import type * as RateLimiterModule from '../solution/src/rate-limiter.ts';
import type * as RedisModule from '../solution/src/redis.ts';
import { closedPort, startRedisProxy } from './redis-proxy.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const load = async <T>(name: string) => (await import(join(target, 'src', name))) as T;
const { createRedis } = await load<typeof RedisModule>('redis.ts');
const { createRateLimiter } = await load<typeof RateLimiterModule>('rate-limiter.ts');
const { createCache } = await load<typeof CacheModule>('cache.ts');
const { acquireLock } = await load<typeof LockModule>('lock.ts');
type AppRedis = RedisModule.AppRedis;

console.log('正在启动临时的 Redis……');
const service = await startRedis();
const clients: AppRedis[] = [];
const open = async (url: string, wait = true) => {
  const client = createRedis(url);
  client.on('error', () => {});
  clients.push(client);
  if (wait && !client.isReady) await once(client, 'ready');
  return client;
};
const within = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, new Promise<'卡住'>((r) => setTimeout(() => r('卡住'), ms).unref())]);
const show = (r: RateLimiterModule.TakeResult | '卡住') =>
  r === '卡住'
    ? '卡住了'
    : `${r.allowed ? '放行' : '拒绝'}${r.unavailable ? '（Redis 不可用）' : `，剩 ${r.remaining} 个`}${r.retryAfterMs > 0 ? `，${r.retryAfterMs} 毫秒后再来` : ''}`;

console.log('① 3 个实例共用一个容量 10 的桶，同时来了 100 个请求');
const gate = await startRedisProxy(service.url);
const three = await Promise.all([1, 2, 3].map(() => open(gate.url)));
const limiters = three.map((client) =>
  createRateLimiter(client, {
    capacity: 10,
    refillPerSecond: 1,
    whenUnavailable: 'deny',
    keyPrefix: 'demo1:',
    now: () => 0,
  }),
);
gate.hold();
const flood = Array.from({ length: 100 }, (_, i) => limiters[i % 3]!.take('user_1'));
await gate.waitHeld(100, 3000);
gate.release();
const passed = (await Promise.all(flood)).filter((r) => r.allowed).length;
console.log(`   放行 ${passed} 个，拒绝 ${100 - passed} 个`);
console.log('   正确的实现：放行 10 个');

console.log('② 容量 5、每秒补 2 个：用完之后，时间往前走');
const client = await open(service.url);
let now = 0;
const limiter = createRateLimiter(client, {
  capacity: 5,
  refillPerSecond: 2,
  whenUnavailable: 'deny',
  keyPrefix: 'demo2:',
  now: () => now,
});
for (let i = 0; i < 5; i += 1) await limiter.take('user_1');
console.log(`   第 6 次：${show(await limiter.take('user_1'))}`);
now += 1250;
console.log(`   过了 1.25 秒：${show(await limiter.take('user_1'))}`);
console.log('   正确的实现：拒绝，500 毫秒后再来；过了 1.25 秒放行，剩 1 个');

console.log('③ Redis 出故障，whenUnavailable 为 allow，timeoutMs 为 300');
const down = await open(`redis://127.0.0.1:${await closedPort()}`, false);
const frozenGate = await startRedisProxy(service.url);
const frozen = await open(frozenGate.url);
frozenGate.freeze();
for (const [name, c] of [
  ['连不上', down],
  ['连上后卡住', frozen],
] as const) {
  const started = performance.now();
  const result = await within(
    createRateLimiter(c, {
      capacity: 5,
      refillPerSecond: 1,
      whenUnavailable: 'allow',
      timeoutMs: 300,
    }).take('user_1'),
    3000,
  );
  console.log(`   ${name}：${show(result)}，用了 ${Math.round(performance.now() - started)} 毫秒`);
}
console.log('   正确的实现：连不上的立刻放行，卡住的约 300 毫秒后放行');

console.log('④ 缓存过期的一瞬间，100 个请求同时读热点会话');
const cache = createCache(client, { ttlMs: 60_000, keyPrefix: 'demo4:' });
let loads = 0;
await Promise.all(
  Array.from({ length: 100 }, () =>
    cache.getOrLoad('ses_1', async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 50)); // 模拟一次 50 毫秒的数据库查询
      return { title: '热点会话' };
    }),
  ),
);
console.log(`   回源（查数据库）${loads} 次`);
console.log('   正确的实现：1 次');

console.log('⑤ A 的锁过期后被 B 拿走，A 这时才释放');
const a = await acquireLock(client, 'demo5', { ttlMs: 50 });
await new Promise((r) => setTimeout(r, 100));
const b = await acquireLock(client, 'demo5', { ttlMs: 10_000 });
const released = await a?.release();
const c = await acquireLock(client, 'demo5', { ttlMs: 10_000 });
console.log(
  `   A 的围栏令牌 ${a?.fence}，B 的 ${b?.fence}；A 释放：${released ? '删掉了锁' : '没删'}；C 再来拿：${c ? '拿到了（B 的锁被 A 删了）' : '拿不到（B 还拿着）'}`,
);
console.log('   正确的实现：A 没删，C 拿不到');

for (const c of clients) if (c.isOpen) c.destroy();
await gate.close();
await frozenGate.close();
await service.stop();
