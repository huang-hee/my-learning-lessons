// 示例共用：起一个临时的 PostgreSQL，建好参考答案的表，用完清理。
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';

export interface ExampleDb {
  pool: Pool;
  url: string;
  version: string;
  close(): Promise<void>;
}

export async function startExampleDb(
  options: { schema?: boolean; max?: number } = {},
): Promise<ExampleDb> {
  const service = await startPostgres();
  const pool = new Pool({ connectionString: service.url, max: options.max ?? 10 });
  pool.on('error', () => {});
  if (options.schema !== false) {
    await pool.query(await readFile(new URL('../solution/schema.sql', import.meta.url), 'utf8'));
  }
  return {
    pool,
    url: service.url,
    version: service.version,
    async close() {
      await pool.end();
      await service.stop();
    },
  };
}

/** 数据库报的错误：错误码加原文 */
export function describeError(error: unknown): string {
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === 'string' ? `${code} ${message}` : message;
}
