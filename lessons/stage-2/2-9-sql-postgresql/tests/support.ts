import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { startPostgres, type PostgresService } from '@mll/lesson-kit/services';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, name);
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示。 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

/** 抛出的东西写成一句给人看的话：数据库的错误带上错误码 */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string'
      ? `${error.message}（错误码 ${code}）`
      : `${error.constructor.name}：${error.message}`;
  }
  return String(error);
}

/**
 * 调用被测代码；抛错时按三段说明报出来，而不是把异常原文直接甩给学习者。
 * hint 根据抛出的错误给出下一步该改哪里，没有可说的返回 undefined
 */
export async function call<T>(
  what: string,
  run: () => Promise<T>,
  hint?: (error: unknown) => string | undefined,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const advice = hint?.(error);
    const happened = `调用 ${what} 时抛出了错误${advice === undefined ? '' : `：${advice}`}`;
    throw new Error(`${happened}\n期望：正常返回\n实际：${describeError(error)}`, {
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

/** 整个判题文件共用一个临时实例，每条要求用自己的库 */
export interface TestDatabase {
  pool: Pool;
  url: string;
  close(): Promise<void>;
}

export interface Databases {
  /** 新建一个空库，执行被测代码的 schema.sql */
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
      const schema = await readFile(targetFile('schema.sql'), 'utf8');
      try {
        await pool.query(schema);
      } catch (error) {
        await pool.end();
        await database.drop();
        throw new Error(
          `schema.sql 在一个空库里执行失败，后面的检查都没法进行\n期望：建表语句全部执行成功\n实际：${describeError(error)}`,
          { cause: error },
        );
      }
      const handle: TestDatabase = {
        pool,
        url: database.url,
        async close() {
          open.delete(handle);
          // 被测代码借走没还的连接没有 error 监听器，删库断开它们时会让判题进程崩掉，先给它们挂上
          const clients = (
            pool as unknown as { _clients?: { on(event: 'error', fn: () => void): void }[] }
          )._clients;
          for (const client of clients ?? []) client.on('error', () => {});
          if (pool.totalCount > pool.idleCount) {
            // 有借了不还的连接：pool.end() 会一直等它们，直接让服务端断开这个库的连接
            const admin = new Client({ connectionString: service.url });
            admin.on('error', () => {});
            await admin.connect();
            await admin.query(
              'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
              [database.name],
            );
            await admin.end();
            void pool.end().catch(() => {});
          } else {
            await pool.end();
          }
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
