import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as RedisModule from '../solution/src/redis.ts';

/** 课程目录 */
export const lessonDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target = process.env['LESSON_TARGET'] ?? join(lessonDir, 'solution');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, name);
}

export type AppRedis = RedisModule.AppRedis;

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.constructor.name}：${error.message}` : String(error);
}

/** 调用被测代码；抛错时按三段说明报出来 */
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
): Promise<{ value?: T; error?: unknown; hung?: true; ms: number }> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<{ hung: true }>((resolve) => {
    timer = setTimeout(() => resolve({ hung: true }), limitMs);
  });
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    const result = await Promise.race([settled, hung]);
    return { ...result, ms: performance.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** 每条要求用自己的键名前缀，互不影响 */
export function randomPrefix(what: string): string {
  return `test:${what}:${randomBytes(4).toString('hex')}:`;
}

/** 等客户端连上；连不上说明 createRedis 有问题 */
export async function ready(client: AppRedis, limitMs = 10_000): Promise<void> {
  if (client.isReady) return;
  const result = await within(once(client, 'ready'), limitMs);
  check(
    result.hung !== true,
    `createRedis 创建的客户端等了 ${limitMs / 1000} 秒还没连上 Redis：要在函数里调用 connect()，url 原样传给 createClient`,
    '客户端连上 Redis（isReady 为 true）',
    `isOpen=${client.isOpen}，isReady=${client.isReady}`,
  );
}

/** 让已经到达的回复、排在后面的微任务都先执行完 */
export async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** 一个可以从外面决定什么时候结束的 promise */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
