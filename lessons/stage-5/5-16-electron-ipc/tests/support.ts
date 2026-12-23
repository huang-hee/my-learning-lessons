import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';

export const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '../solution');

/** 失败说明写成三段：发生了什么、期望、实际 */
export function compare(actual: unknown, expected: unknown, action: string) {
  expect(actual, `发生了什么：${action}\n期望：${show(expected)}\n实际：${show(actual)}`).toEqual(
    expected,
  );
}

export function show(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

/** 等结果，抛出异常时换成一句能比较的话 */
export async function outcome<T>(run: () => T | Promise<T>): Promise<T | string> {
  try {
    return await run();
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    return `抛出 ${code ?? message ?? String(error)}`;
  }
}

/** 判题只在课程目录的 build/ 里建临时目录 */
export async function withDirectory(run: (directory: string) => Promise<void>) {
  const build = join(import.meta.dirname, '../build');
  await mkdir(build, { recursive: true });
  const directory = await mkdtemp(join(build, 'judge-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
