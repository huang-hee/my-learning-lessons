// node examples/no-error-listener.ts：客户端没有监听 error 事件，连上之后断一次线，整个进程就退出了
import { createClient } from 'redis';
import { startRedis } from '@mll/lesson-kit/services';
import { startRedisProxy } from '../dev/redis-proxy.ts';

const service = await startRedis();
// 经过一个代理连 Redis，方便在中途掐断连接
const proxy = await startRedisProxy(service.url);

// region crash
const client = createClient({ url: proxy.url });
// 少了这一行：client.on('error', (error) => console.warn(error.message));
await client.connect();
const timer = setInterval(() => {
  void client.ping().then((reply) => console.log(`服务在处理请求：PING → ${reply}`));
}, 100);
// endregion crash

process.on('exit', (code) => console.log(`进程退出，退出码 ${code}`));
setTimeout(() => {
  console.log('Redis 的连接断了一次（网络抖动、Redis 重启都会这样）');
  proxy.disconnect();
}, 250);
// 有 error 监听器时会走到这里：驱动自己重连，服务照常
setTimeout(() => {
  clearInterval(timer);
  client.destroy();
  void proxy.close().then(() => service.stop());
}, 1500);
