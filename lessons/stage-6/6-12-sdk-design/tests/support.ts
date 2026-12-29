import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import {
  SERVICE_TOKEN,
  startService,
  type Service,
  type ServiceOptions,
} from '../service/server.ts';
import type * as DecodeModule from '../solution/src/decode.ts';
import type * as SdkModule from '../solution/src/index.ts';

export const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
export const { createKnowledgeClient, SdkError } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof SdkModule;
export const { readAsk } = (await import(join(target, 'src', 'decode.ts'))) as typeof DecodeModule;

/** 说明写三段：发生了什么、期望什么、实际是什么 */
export class Failure extends Error {}

export function fail(what: string, expected: string, actual: string): never {
  throw new Failure(`${what}\n期望：${expected}\n实际：${actual}`);
}

export function show(value: unknown): string {
  return inspect(value, { breakLength: Infinity, compact: true, depth: 4, maxArrayLength: 12 });
}

export function equal(actual: unknown, expected: unknown, what: string): void {
  if (!isDeepStrictEqual(actual, expected)) fail(what, show(expected), show(actual));
}

export function describe(error: unknown): string {
  if (!(error instanceof Error)) return show(error);
  const code = 'code' in error && typeof error.code === 'string' ? `（${error.code}）` : '';
  return `${error.name}${code}：${error.message}`;
}

/** 一条要求。练习代码抛出的异常也写成三段 */
export function requirement(name: string, run: () => Promise<void> | void, timeout = 15_000): void {
  test(name, { timeout }, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof Failure) throw error;
      throw new Error(`你的代码抛出了异常\n期望：${name}\n实际：${describe(error)}`, {
        cause: error,
      });
    }
  });
}

/** 限时等待：练习代码一直不结束时，说清在等什么 */
export async function within<T>(what: string, work: Promise<T>, ms = 4000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Failure(`${what}\n期望：${ms} 毫秒内结束\n实际：还没有结束`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function withService(
  options: ServiceOptions,
  work: (
    client: SdkModule.KnowledgeClient,
    service: Service,
    connect: (options?: Partial<SdkModule.SdkOptions>) => SdkModule.KnowledgeClient,
  ) => Promise<void>,
): Promise<void> {
  const service = await startService(options);
  const connect = (more: Partial<SdkModule.SdkOptions> = {}) =>
    createKnowledgeClient({ origin: service.origin, token: SERVICE_TOKEN, ...more });
  try {
    await work(connect(), service, connect);
  } finally {
    await service.stop();
  }
}

/** 应该失败的调用：返回 SdkError，没有失败或者抛了别的都不通过 */
export async function failure(
  what: string,
  call: () => Promise<unknown>,
  code: SdkModule.SdkErrorCode,
): Promise<SdkModule.SdkError> {
  let result: unknown;
  try {
    result = await within(what, call());
  } catch (error) {
    if (error instanceof Failure) throw error;
    if (error instanceof SdkError && error.code === code) return error;
    fail(what, `抛出 code 为 ${code} 的 SdkError`, describe(error));
  }
  return fail(what, `抛出 code 为 ${code} 的 SdkError`, `没有抛错，返回 ${show(result)}`);
}
