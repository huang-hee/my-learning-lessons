// 来自 2.12 的 src/redis.ts，加了两处：记录是否连着（指标和「重连后补齐」要用），
// 断线后重新连上时通知调用方。
import { createClient } from 'redis';
import type { Logger } from './logger.ts';

export function createRedis(url: string, log: Logger, onReconnect: () => void = () => {}) {
  const client = createClient({
    url,
    // 没连上时命令立刻失败，不排进离线队列让调用方一直等
    disableOfflineQueue: true,
  });
  let down = false;
  let connected = false;
  // 客户端是 EventEmitter：error 事件没有监听器时会让整个进程退出
  client.on('error', (error: Error) => {
    if (!down) log.warn({ err: error.message }, 'Redis 连接出错，后台继续重连');
    down = true;
    connected = false;
  });
  client.on('ready', () => {
    connected = true;
    if (!down) return;
    down = false;
    log.info('Redis 已重新连上');
    onReconnect();
  });
  // 连不上时 connect() 不会失败，而是按重连策略一直重试，所以这里不等它
  client.connect().catch(() => {});
  return {
    client,
    connected: () => connected,
  };
}

export type AppRedis = ReturnType<typeof createRedis>;
