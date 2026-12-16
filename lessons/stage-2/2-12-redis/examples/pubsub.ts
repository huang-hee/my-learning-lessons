// node examples/pubsub.ts：发布订阅只转发给此刻在线的订阅者，不保存消息
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createClient } from 'redis';
import { startRedisProxy } from '../dev/redis-proxy.ts';
import { sleep, startExampleRedis } from './support.ts';

const redis = await startExampleRedis();
const publisher = await redis.connect();
// 频道不分编号库，整个 Redis 共用：名字带上随机部分，免得和别人撞上
const channel = `session:ses_1:${randomBytes(4).toString('hex')}`;

// region offline
console.log('① 还没有人订阅时发布：PUBLISH 返回收到的订阅者个数');
console.log(`   PUBLISH → ${await publisher.publish(channel, '第 1 条')}，这条消息没有保存下来`);
// endregion offline

// region online
console.log('② 两个订阅者在线时发布');
// 订阅的连接只用来收消息，和发命令的连接分开。甲经过一个代理连 Redis，方便在中途掐断
const proxy = await startRedisProxy(redis.url);
const subscribers = ['甲', '乙'].map((name) => {
  const subscriber = createClient({ url: name === '甲' ? proxy.url : redis.url });
  subscriber.on('error', () => {});
  return { name, subscriber };
});
for (const { name, subscriber } of subscribers) {
  await subscriber.connect();
  await subscriber.subscribe(channel, (message) => console.log(`   订阅者${name}收到：${message}`));
}
console.log(`   PUBLISH → ${await publisher.publish(channel, '第 2 条')}`);
await sleep(50);
// endregion online

// region gap
console.log('③ 订阅者甲断线重连期间发布：驱动会自动重新订阅，但断线期间的消息甲收不到');
const [first] = subscribers;
proxy.disconnect();
// 等 Redis 那边也发现甲断开了：这个频道的订阅者变成 1 个
while ((await publisher.pubSubNumSub(channel))[channel] !== 1) await sleep(5);
console.log(`   PUBLISH → ${await publisher.publish(channel, '第 3 条')}`);
await once(first!.subscriber, 'ready');
await sleep(50);
console.log(`   甲重连后 PUBLISH → ${await publisher.publish(channel, '第 4 条')}`);
await sleep(50);
// endregion gap

for (const { subscriber } of subscribers) subscriber.destroy();
await proxy.close();
await redis.close();
