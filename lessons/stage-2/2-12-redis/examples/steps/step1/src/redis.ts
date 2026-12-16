import { createClient } from 'redis';

// region create-redis
/**
 * 按 url 创建客户端，在后台开始连接，不等连上就返回：Redis 没起来时服务照样能启动。
 * url 可能带密码和库号（redis://:密码@127.0.0.1:6380/3），原样交给驱动，不自己拼。
 */
export function createRedis(url: string) {
  const client = createClient({ url });
  let down = false;
  // 客户端是 EventEmitter：error 事件没有监听器时会直接抛出，整个进程退出。
  // 断线后驱动每次重连失败都会发一次 error，这里只在刚断开时打印一行
  client.on('error', (error: Error) => {
    if (!down) console.warn(`Redis 连接出错：${error.message}，后台继续重连`);
    down = true;
  });
  client.on('ready', () => {
    if (down) console.warn('Redis 已重新连上');
    down = false;
  });
  // 连不上时 connect() 不会失败，而是按重连策略一直重试，所以这里不等它
  client.connect().catch(() => {});
  return client;
}
// endregion create-redis

export type AppRedis = ReturnType<typeof createRedis>;
