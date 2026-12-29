import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import type * as Download from '../solution/src/download.ts';
import type * as Manifest from '../solution/src/manifest.ts';
import type * as Packaging from '../solution/src/packaging.ts';
import type * as PolicyLink from '../solution/src/policy-link.ts';
import type * as Update from '../solution/src/update.ts';
import type * as Errors from '../solution/src/update-error.ts';
import type * as Updater from '../solution/src/updater.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '../solution');
const load = (name: string): Promise<unknown> => import(join(target, 'src', `${name}.ts`));

export const { packageOptions } = (await load('packaging')) as typeof Packaging;
export const { readManifest } = (await load('manifest')) as typeof Manifest;
export const { decideUpdate } = (await load('update')) as typeof Update;
export const { downloadPackage, verifyPackage } = (await load('download')) as typeof Download;
export const { createUpdater } = (await load('updater')) as typeof Updater;
export const { createLinkInbox, parsePolicyLink } = (await load(
  'policy-link',
)) as typeof PolicyLink;
export const { UpdateError } = (await load('update-error')) as typeof Errors;

/** 失败说明写成三段：发生了什么、期望、实际 */
export function compare(actual: unknown, expected: unknown, action: string) {
  expect(actual, `发生了什么：${action}\n期望：${show(expected)}\n实际：${show(actual)}`).toEqual(
    expected,
  );
}

export function show(value: unknown): string {
  if (typeof value === 'function') return '一个函数';
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

/** 等结果，抛出异常时换成一句能比较的话。迟迟没有结果也算一种结果 */
export async function outcome<T>(run: () => T | Promise<T>, seconds = 5): Promise<T | string> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(`等了 ${seconds} 秒还没有结束`), seconds * 1000);
  });
  const attempt = async () => run();
  try {
    return await Promise.race([attempt(), late]);
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    return `抛出 ${code ?? message ?? String(error)}`;
  } finally {
    clearTimeout(timer);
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
