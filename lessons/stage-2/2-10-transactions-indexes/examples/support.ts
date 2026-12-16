// 示例共用：起一个临时的 PostgreSQL，建好本课的表；再提供两条独立的连接 A、B，按时间线一步步执行。
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';

export interface ExampleDb {
  pool: Pool;
  url: string;
  version: string;
  close(): Promise<void>;
}

export async function startExampleDb(options: { max?: number } = {}): Promise<ExampleDb> {
  const service = await startPostgres();
  const pool = new Pool({ connectionString: service.url, max: options.max ?? 10 });
  pool.on('error', () => {});
  await pool.query(await readFile(new URL('../solution/schema.sql', import.meta.url), 'utf8'));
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

export function describeError(error: unknown): string {
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === 'string' ? `${code} ${message}` : message;
}

/** 一条独立的连接，执行时把语句和结果按时间线打印出来 */
export interface Session {
  name: string;
  pid: number;
  /** 执行并打印；出错时打印错误码和原文，返回 undefined */
  run(sql: string, values?: unknown[]): Promise<Record<string, unknown>[] | undefined>;
  /** 开始执行但不等它：用于会被锁住的语句 */
  start(sql: string, values?: unknown[]): Promise<Record<string, unknown>[] | undefined>;
  end(): Promise<void>;
}

function show(result: {
  command: string;
  rowCount: number | null;
  rows: Record<string, unknown>[];
}) {
  if (result.command === 'SELECT') {
    return result.rows.length === 0
      ? '（没有行）'
      : result.rows.map((row) => JSON.stringify(row)).join(' ');
  }
  return result.command === 'UPDATE' || result.command === 'INSERT' || result.command === 'DELETE'
    ? `${result.command} ${result.rowCount} 行`
    : result.command;
}

export async function connect(url: string, name: string): Promise<Session> {
  const client = new Client({ connectionString: url });
  client.on('error', () => {});
  await client.connect();
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
  const execute = async (sql: string, values: unknown[] = []) => {
    try {
      const result = await client.query(sql, values);
      console.log(`   ${name}  ${sql}  →  ${show(result)}`);
      return result.rows as Record<string, unknown>[];
    } catch (error) {
      console.log(`   ${name}  ${sql}  →  报错 ${describeError(error)}`);
      return undefined;
    }
  };
  return {
    name,
    pid,
    run: execute,
    start(sql, values) {
      return execute(sql, values);
    },
    end: () => client.end(),
  };
}

/** 等到某条连接卡在锁上（pg_stat_activity 里 wait_event_type 是 Lock），打印出来 */
export async function waitBlocked(pool: Pool, session: Session, sql: string): Promise<void> {
  for (;;) {
    const result = await pool.query<{ waiting: boolean }>(
      "SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1",
      [session.pid],
    );
    if (result.rows[0]?.waiting === true) break;
    await sleep(10);
  }
  console.log(`   ${session.name}  ${sql}  →  （等待别人的锁……）`);
}
