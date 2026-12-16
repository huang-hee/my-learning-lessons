import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { startPostgres, type PostgresService } from '@mll/lesson-kit/services';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 课程目录：判题自己的子进程脚本在这里 */
export const lessonDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, name);
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示。 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

/** 抛出的东西写成一句给人看的话：数据库的错误带上错误码，包了一层的带上原因 */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const text =
      typeof code === 'string'
        ? `${error.message}（错误码 ${code}）`
        : `${error.constructor.name}：${error.message}`;
    return error.cause === undefined ? text : `${text}；原因：${describeError(error.cause)}`;
  }
  return String(error);
}

/** 调用被测代码；抛错时按三段说明报出来，而不是把异常原文直接甩给学习者 */
export async function call<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new Error(`调用 ${what} 时抛出了错误\n期望：正常返回\n实际：${describeError(error)}`, {
      cause: error,
    });
  }
}

/** 等 promise 结束，最多等 limitMs：实现有问题时不至于卡住整个判题 */
export async function within<T>(
  promise: Promise<T>,
  limitMs: number,
): Promise<{ value?: T; error?: unknown; hung?: true }> {
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<{ hung: true }>((resolve) => {
    timer = setTimeout(() => resolve({ hung: true }), limitMs);
  });
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    return await Promise.race([settled, hung]);
  } finally {
    clearTimeout(timer);
  }
}

/** 整个判题文件共用一个临时实例，每条要求用自己的库，建好被测代码的 schema.sql、indexes.sql、queue.sql */
export interface TestDatabase {
  pool: Pool;
  url: string;
  name: string;
  /** 再开一条独立的连接（观察、加锁用），close 时一起关 */
  connect(applicationName?: string): Promise<Client>;
  close(): Promise<void>;
}

export interface Databases {
  fresh(options?: { max?: number }): Promise<TestDatabase>;
  stop(): Promise<void>;
}

export async function startDatabases(): Promise<Databases> {
  const service: PostgresService = await startPostgres();
  const open = new Set<TestDatabase>();
  return {
    async fresh(options = {}) {
      const database = await service.createDatabase();
      const pool = new Pool({ connectionString: database.url, max: options.max ?? 5 });
      // 收尾时连接被断开会触发 error 事件，判题不关心
      pool.on('error', () => {});
      for (const file of ['schema.sql', 'indexes.sql', 'queue.sql']) {
        try {
          await pool.query(await readFile(targetFile(file), 'utf8'));
        } catch (error) {
          await pool.end();
          await database.drop();
          throw new Error(
            `${file} 在一个空库里执行失败，后面的检查都没法进行\n期望：建表语句全部执行成功\n实际：${describeError(error)}`,
            { cause: error },
          );
        }
      }
      const clients = new Set<Client>();
      const handle: TestDatabase = {
        pool,
        url: database.url,
        name: database.name,
        async connect(applicationName) {
          const client = new Client({
            connectionString: database.url,
            ...(applicationName === undefined ? {} : { application_name: applicationName }),
          });
          client.on('error', () => {});
          await client.connect();
          clients.add(client);
          return client;
        },
        async close() {
          open.delete(handle);
          for (const client of clients) await client.end().catch(() => {});
          // 被测代码借走没还的连接没有 error 监听器，删库断开它们时会让判题进程崩掉，先给它们挂上
          const borrowed = (
            pool as unknown as { _clients?: { on(event: 'error', fn: () => void): void }[] }
          )._clients;
          for (const client of borrowed ?? []) client.on('error', () => {});
          // 子进程、借了不还的连接：一律让服务端断开这个库上的连接，再删库
          const admin = new Client({ connectionString: service.url });
          admin.on('error', () => {});
          await admin.connect();
          await admin.query(
            'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
            [database.name],
          );
          await admin.end();
          // 有借了不还的连接时 pool.end() 会一直等它们，不等
          if (pool.totalCount > pool.idleCount) void pool.end().catch(() => {});
          else await pool.end();
          await database.drop();
        },
      };
      open.add(handle);
      return handle;
    },
    async stop() {
      for (const handle of [...open]) await handle.close();
      await service.stop();
    },
  };
}

/** 每隔 20 毫秒看一次条件，最多等 limitMs；到时间还不满足返回 false */
export async function waitUntil(
  condition: () => Promise<boolean>,
  limitMs: number,
): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    if (await condition()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 假时钟：判题拨动它来模拟租约到期、退避到点，不等真实时间 */
export class FakeClock {
  time: number;
  constructor(start = Date.parse('2026-05-01T00:00:00.000Z')) {
    this.time = start;
  }
  readonly now = (): Date => new Date(this.time);
  advance(ms: number): void {
    this.time += ms;
  }
}
