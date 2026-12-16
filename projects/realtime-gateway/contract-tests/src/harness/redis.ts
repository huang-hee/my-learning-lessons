// 多实例用例的 Redis：lesson-kit 起的临时实例，加一个能「拔线」的 TCP 代理（思路同 2.12 的 dev/redis-proxy.ts）。
import { randomBytes } from 'node:crypto';
import { createServer, connect, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/** 每组网关一个随机前缀：发布订阅的频道不受编号库隔离，几节课、几个判题共用一个 Redis 时不能撞名 */
export function randomPrefix(): string {
  return `gw-test-${randomBytes(4).toString('hex')}:`;
}

export interface RedisProxy {
  /** 和目标地址一样的密码、库号，只换了主机和端口 */
  readonly url: string;
  /** 断开现有连接，之后来的连接也立即断开，就像 Redis 挂了 */
  cut(): void;
  /** 恢复转发 */
  restore(): void;
  close(): Promise<void>;
}

export async function startRedisProxy(targetUrl: string): Promise<RedisProxy> {
  const target = new URL(targetUrl);
  const sockets = new Set<Socket>();
  let down = false;
  const server = createServer((client) => {
    if (down) {
      client.destroy();
      return;
    }
    const upstream = connect({ host: target.hostname, port: Number(target.port || 6379) });
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream);
    upstream.pipe(client);
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolveListening) => server.once('listening', resolveListening));
  const url = new URL(targetUrl);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as AddressInfo).port);
  return {
    url: url.toString(),
    cut() {
      down = true;
      for (const socket of sockets) socket.destroy();
    },
    restore() {
      down = false;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolveClosed) => server.close(resolveClosed));
    },
  };
}
