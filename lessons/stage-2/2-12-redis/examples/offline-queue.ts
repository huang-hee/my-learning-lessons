// node examples/offline-queue.ts：Redis 连不上、卡住时，node-redis 的命令会怎样
import { once } from 'node:events';
import { createClient } from 'redis';
import { closedPort, startRedisProxy } from '../dev/redis-proxy.ts';
import { describeError, sleep, startExampleRedis } from './support.ts';

const redis = await startExampleRedis();
const watcher = await redis.connect();
const timed = async (run: () => Promise<unknown>) => {
  const started = performance.now();
  const result = await run().then(
    (value) => `返回 ${JSON.stringify(value)}`,
    (error: unknown) => `失败 ${describeError(error)}`,
  );
  return `${result}（${Math.round(performance.now() - started)} 毫秒）`;
};
const giveUpAfter = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, sleep(ms).then(() => '超时，不等了')]);

// region queued
console.log('① 默认配置，Redis 还没起来：INCR 等 200 毫秒放弃；500 毫秒后 Redis 起来了');
const port = await closedPort();
// 同样的密码和库号，只是端口上暂时没有 Redis
const downUrl = new URL(redis.url);
downUrl.port = String(port);
const queued = createClient({ url: downUrl.toString() });
queued.on('error', () => {});
queued.connect().catch(() => {});
console.log(`   INCR visits：${await giveUpAfter(queued.incr('visits'), 200)}`);
await sleep(300);
const proxy = await startRedisProxy(redis.url, { port });
await once(queued, 'ready');
await sleep(50);
console.log(
  `   Redis 起来之后，visits = ${await watcher.get('visits')}：调用方早就放弃了，命令还是执行了`,
);
queued.destroy();
// endregion queued

// region timeout
console.log('② 默认配置，Redis 一直起不来：命令在离线队列里最多等多久');
const never = createClient({ url: `redis://127.0.0.1:${await closedPort()}` });
never.on('error', () => {});
never.connect().catch(() => {});
console.log(`   GET visits：${await timed(() => never.get('visits'))}`);
never.destroy();
// endregion timeout

// region disabled
console.log('③ disableOfflineQueue: true，Redis 起不来：没连上时命令立刻失败');
const fast = createClient({
  url: `redis://127.0.0.1:${await closedPort()}`,
  disableOfflineQueue: true,
});
fast.on('error', () => {});
fast.connect().catch(() => {});
console.log(`   GET visits：${await timed(() => fast.get('visits'))}`);
fast.destroy();
// endregion disabled

// region frozen
console.log('④ 连上之后 Redis 卡住不回：命令已经发出去了，离线队列和它的超时都管不着');
const stuck = createClient({ url: proxy.url, disableOfflineQueue: true });
stuck.on('error', () => {});
await stuck.connect();
proxy.freeze();
console.log(`   GET visits：${await timed(() => giveUpAfter(stuck.get('visits'), 6000))}`);
stuck.destroy();
// endregion frozen

await proxy.close();
await redis.close();
