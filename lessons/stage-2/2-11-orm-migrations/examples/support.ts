// 示例共用：起一个临时的 PostgreSQL，执行 0001_init 建好表。
import { readFile } from 'node:fs/promises';
import { Client, Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';

export interface ExampleDb {
  pool: Pool;
  url: string;
  version: string;
  /** 一条独立的连接，扮演另一个请求或另一个进程 */
  connect(): Promise<Client>;
  close(): Promise<void>;
}

export async function startExampleDb(options: { schema?: boolean } = {}): Promise<ExampleDb> {
  const service = await startPostgres();
  const pool = new Pool({ connectionString: service.url, max: 10 });
  pool.on('error', () => {});
  if (options.schema !== false) {
    const init = new URL('../solution/migrations/0001_init.up.sql', import.meta.url);
    await pool.query(await readFile(init, 'utf8'));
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
