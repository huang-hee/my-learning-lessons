// 示例共用：起一个临时的 PostgreSQL，执行参考答案的 schema.sql、indexes.sql、queue.sql。
import { readFile } from 'node:fs/promises';
import { Client, Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';

export interface ExampleDb {
  pool: Pool;
  url: string;
  version: string;
  /** 一条独立的连接，扮演另一个消费者、另一个进程 */
  connect(): Promise<Client>;
  close(): Promise<void>;
}

export async function startExampleDb(): Promise<ExampleDb> {
  const service = await startPostgres();
  const pool = new Pool({ connectionString: service.url, max: 10 });
  pool.on('error', () => {});
  for (const file of ['schema.sql', 'indexes.sql', 'queue.sql']) {
    await pool.query(await readFile(new URL(`../solution/${file}`, import.meta.url), 'utf8'));
  }
  const clients: Client[] = [];
  return {
    pool,
    url: service.url,
    version: service.version,
    async connect() {
      const client = new Client({ connectionString: service.url });
      client.on('error', () => {});
      await client.connect();
      clients.push(client);
      return client;
    },
    async close() {
      for (const client of clients) await client.end();
      await pool.end();
      await service.stop();
    },
  };
}

export function describeError(error: unknown): string {
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === 'string' ? `${code} ${message}` : message;
}

/** 从脚本开始到现在过了多少毫秒，打印时间线用 */
const started = performance.now();
export const elapsed = () => `[${String(Math.round(performance.now() - started)).padStart(5)} ms]`;

/** 等 promise 最多 ms 毫秒，到时间还没结束返回「还在等」 */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | '还在等'> {
  return Promise.race([
    promise,
    new Promise<'还在等'>((resolve) => setTimeout(() => resolve('还在等'), ms).unref()),
  ]);
}
