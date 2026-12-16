// 示例共用：起一个临时的 Redis，按它给的 url 建连接；结束时先关连接，再停 Redis。
import { createClient } from 'redis';
import { startRedis } from '@mll/lesson-kit/services';

const newClient = (url: string) => createClient({ url });
export type Client = ReturnType<typeof newClient>;

export interface ExampleRedis {
  /** 带随机密码的地址，每次运行都不同 */
  url: string;
  version: string;
  /** 新建一条连接并等它连上 */
  connect(url?: string): Promise<Client>;
  close(): Promise<void>;
}

export async function startExampleRedis(): Promise<ExampleRedis> {
  const service = await startRedis();
  const clients = new Set<Client>();
  return {
    url: service.url,
    version: service.version,
    async connect(url = service.url) {
      const client = newClient(url);
      client.on('error', () => {});
      clients.add(client);
      await client.connect();
      return client;
    },
    async close() {
      for (const client of clients) if (client.isOpen) client.destroy();
      await service.stop();
    },
  };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.constructor.name}：${error.message}` : String(error);
}
