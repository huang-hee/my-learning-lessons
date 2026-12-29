import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import {
  LEGACY_ACCOUNT,
  startLegacy,
  type LegacyOptions,
  type LegacyRequest,
  type LegacyServer,
} from '../legacy/server.ts';
import type * as ClientModule from '../solution/src/client.ts';
import type * as ServerModule from '../solution/src/index.ts';
import type * as RowsModule from '../solution/src/rows.ts';
import type * as StoreModule from '../solution/src/store.ts';
import type * as SyncModule from '../solution/src/sync.ts';
import type { Clock, LegacyClient, LegacyPage } from '../solution/src/types.ts';

export const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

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

function describe(error: unknown): string {
  if (!(error instanceof Error)) return show(error);
  const code = 'code' in error && typeof error.code === 'string' ? `（${error.code}）` : '';
  return `${error.name}${code}：${error.message}`;
}

/** 一条要求。练习代码抛出的异常也写成三段 */
export function requirement(name: string, run: () => Promise<void> | void): void {
  test(name, async () => {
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
export async function within<T>(what: string, work: Promise<T>, ms = 5000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Failure(`${what}\n期望：${ms / 1000} 秒内有结果\n实际：一直没有结束`));
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export type Outcome<T> = { value: T } | { error: unknown };
export async function outcomeOf<T>(work: Promise<T>): Promise<Outcome<T>> {
  try {
    return { value: await work };
  } catch (error) {
    if (error instanceof Failure) throw error;
    return { error };
  }
}

/** 应该抛出 LegacyError 的地方：核对 code */
export function expectCode<T>(outcome: Outcome<T>, code: string, what: string): void {
  if ('value' in outcome) fail(what, `抛出 code 为 ${code} 的 LegacyError`, '没有抛出错误');
  const { error } = outcome;
  const actual = error instanceof Error && 'code' in error ? error.code : undefined;
  if (actual !== code) fail(what, `抛出 code 为 ${code} 的 LegacyError`, describe(error));
}

const load = (name: string) => import(join(target, 'src', name)) as Promise<unknown>;
export const loadRows = () => load('rows.ts') as Promise<typeof RowsModule>;
export const loadClient = () => load('client.ts') as Promise<typeof ClientModule>;
export const loadStore = () => load('store.ts') as Promise<typeof StoreModule>;
export const loadSync = () => load('sync.ts') as Promise<typeof SyncModule>;
export const loadServer = () => load('index.ts') as Promise<typeof ServerModule>;

/**
 * 假时钟：不真的等，把时间拨到最早该醒的时刻；同一时刻该醒的一起醒，和真的定时器一样。
 * 从 1950 开始，用来抓「每到整秒就清零」的限速
 */
export function fakeClock(): Clock {
  let time = 1950;
  let sleepers: { until: number; wake: () => void }[] = [];
  const advance = () => {
    time = Math.max(time, Math.min(...sleepers.map(({ until }) => until)));
    const due = sleepers.filter(({ until }) => until <= time);
    sleepers = sleepers.filter(({ until }) => until > time);
    if (sleepers.length > 0) setImmediate(advance);
    for (const { wake } of due) wake();
  };
  return {
    now: () => time,
    sleep: (ms) =>
      new Promise((resolve) => {
        sleepers.push({ until: time + Math.max(0, ms), wake: resolve });
        if (sleepers.length === 1) setImmediate(advance);
      }),
  };
}

/** 记下每次调用 fetch 的时刻，用完还原 */
export async function withFetchTimes<T>(
  clock: Clock,
  run: (sent: number[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const sent: number[] = [];
  globalThis.fetch = (...args) => {
    sent.push(clock.now());
    return original(...args);
  };
  try {
    return await run(sent);
  } finally {
    globalThis.fetch = original;
  }
}

export async function withLegacy(
  options: LegacyOptions & { password?: string; timeoutMs?: number },
  run: (client: LegacyClient, legacy: LegacyServer, clock: Clock) => Promise<void>,
): Promise<void> {
  const { createLegacyClient } = await loadClient();
  const clock = fakeClock();
  const legacy = await startLegacy({ ...options, now: () => clock.now() });
  try {
    const client = createLegacyClient({
      origin: legacy.origin,
      user: LEGACY_ACCOUNT.user,
      password: options.password ?? LEGACY_ACCOUNT.password,
      timeoutMs: options.timeoutMs ?? 4000,
      clock,
    });
    await run(client, legacy, clock);
  } finally {
    await legacy.stop();
  }
}

/** 任意一秒内最多有几个请求 */
export function busiestSecond(times: readonly number[]): number {
  return Math.max(
    0,
    ...times.map((at) => times.filter((other) => other > at - 1000 && other <= at).length),
  );
}

export function describeRequests(requests: readonly LegacyRequest[]): string {
  return requests
    .map(({ at, kind, page }) => `${at} 毫秒${kind === 'login' ? '登录' : `取第 ${page} 页`}`)
    .join('，');
}

/** 不经过网络的数据来源，可以精确地控制第几次取页时发生什么 */
export function scriptedSource(rows: string[], before?: (call: number, page: number) => void) {
  const pages: number[] = [];
  const client: LegacyClient = {
    async fetchPage(page): Promise<LegacyPage> {
      pages.push(page);
      if (pages.length > 200) {
        throw new Failure('同步一直在取页\n期望：取完就停\n实际：已经取了 200 次');
      }
      before?.(pages.length, page);
      await Promise.resolve();
      return { total: rows.length, lines: rows.slice((page - 1) * 50, page * 50) };
    },
  };
  return { client, pages, rows };
}

/** 造 count 行好数据，序号从大到小 */
export function goodRows(count: number, amount = 500): string[] {
  return Array.from({ length: count }, (_, index) => {
    const id = 2000 + count - index;
    return `${id}|城市${id}|员工|${amount}.00|2025-07-01||00042731|`;
  });
}

export async function withStore(
  run: (db: DatabaseSync, reopen: () => DatabaseSync, path: string) => Promise<void>,
): Promise<void> {
  const { openStore } = await loadStore();
  const dir = mkdtempSync(join(tmpdir(), 'mll-6.11-'));
  const path = join(dir, 'standards.sqlite');
  let db = openStore(path);
  try {
    await run(
      db,
      () => {
        db.close();
        db = openStore(path);
        return db;
      },
      path,
    );
  } finally {
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
