import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { vi } from 'vitest';
import type { Connection, RunEvent } from '../solution/src/run-feed.ts';
import type { Row } from '../solution/src/portal.ts';
import type { Rejected, Store, Ticket } from '../solution/src/sync.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

export const load = async <Module>(name: string): Promise<Module> =>
  (await import(join(target, 'src', name))) as Module;

const show = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : inspect(value, { breakLength: Infinity, compact: true, depth: 4 }).replace(/\s*\n\s*/g, ' ');

class Verdict extends Error {}

export function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Verdict(`${what}\n期望：${show(expected)}\n实际：${show(actual)}`);
}

/** 运行练习代码。它自己抛出异常时，也写成「说明、期望、实际」。 */
export function guard<Result>(what: string, run: () => Result): Result {
  try {
    return run();
  } catch (error) {
    if (error instanceof Verdict) throw error;
    fail(what, '不抛出异常', `抛出了 ${describe(error)}`);
  }
}

/** 异常写成一行，不带调用栈。 */
export const describe = (error: unknown): string =>
  error instanceof Error ? `${error.name}：${error.message}` : show(error);

export function equal(what: string, expected: unknown, actual: unknown): void {
  if (!isDeepStrictEqual(actual, expected)) fail(what, expected, actual);
}

/** 真的定时器，在测试文件换成假的之前留一份。 */
const realTimeout = setTimeout;

/**
 * 往前拨一段时间，默认一秒钟，让晚一点再通知、晚一点再断开的写法都执行完。
 * 用的是假的定时器（测试文件开头打开），不用真的等。最后的 20 毫秒留给不走定时器的写法，如 MessageChannel。
 */
export async function settle(ms = 1000): Promise<void> {
  try {
    await vi.advanceTimersByTimeAsync(ms);
    await new Promise((done) => realTimeout(done, 20));
  } catch (error) {
    guard('面板或者连接的定时器到点以后', () => {
      throw error;
    });
  }
}

interface Link {
  runId: string;
  after: number;
  onEvent: (event: RunEvent) => void;
  open: boolean;
}

/** 判题用的服务端：记下每一条连接，关掉以后仍然能让它送来迟到的事件。 */
export class Wire {
  readonly links: Link[] = [];
  private readonly history = new Map<string, RunEvent[]>();
  /** 设成 false 时，重新连接不马上补发，要等 replay()。 */
  eager = true;
  /** 设成 true 时，写的事件都丢在路上，只留在服务端的历史里。 */
  losing = false;

  connect = (runId: string, after: number, onEvent: Link['onEvent']): Connection => {
    const link = { runId, after, onEvent, open: true };
    this.links.push(link);
    if (this.eager) this.replay(link);
    return {
      close: () => {
        link.open = false;
      },
    };
  };

  get open(): string[] {
    return this.links.filter((link) => link.open).map((link) => link.runId);
  }

  write(runId: string, text: string, last = false): void {
    const events = this.history.get(runId) ?? [];
    const event = { seq: events.length + 1, text, last };
    this.history.set(runId, [...events, event]);
    if (this.losing) return;
    // 先抄一份：收到事件就重新连接的写法，会在途中加进新的连接，那条要靠补发
    for (const link of [...this.links]) {
      if (link.open && link.runId === runId) this.send(link, event);
    }
  }

  /** 从这条连接要的那一条之后，把历史补发一遍。 */
  replay(link: Link): void {
    for (const event of (this.history.get(link.runId) ?? []).slice(link.after)) {
      this.send(link, event);
    }
  }

  send(link: Link, event: RunEvent): void {
    guard(`${link.runId} 的第 ${event.seq} 条「${event.text}」送到时`, () => {
      link.onEvent(event);
    });
  }
}

/** 判题用的库，写入可以指定第几次失败。 */
export class MemoryStore implements Store {
  cursor: number;
  readonly tickets = new Map<number, Ticket>();
  readonly rejected = new Map<number, Rejected>();
  broken: 'saveTickets' | 'saveRejected' | undefined;
  /** 写入被拒绝过几次。 */
  refused = 0;

  constructor(cursor = 0) {
    this.cursor = cursor;
  }

  loadCursor = (): Promise<number> => Promise.resolve(this.cursor);

  saveCursor = (no: number): Promise<void> => {
    this.cursor = no;
    return Promise.resolve();
  };

  saveTickets = (tickets: Ticket[]): Promise<void> => {
    if (this.broken === 'saveTickets' && tickets.length > 0) return this.refuse();
    for (const ticket of tickets) this.tickets.set(ticket.no, ticket);
    return Promise.resolve();
  };

  saveRejected = (rejected: Rejected[]): Promise<void> => {
    if (this.broken === 'saveRejected' && rejected.length > 0) return this.refuse();
    for (const item of rejected) this.rejected.set(item.row.no, item);
    return Promise.resolve();
  };

  /** 断点已经越过、却哪张表里都没有的工单。 */
  skipped(rows: readonly Row[]): number[] {
    return rows
      .map((row) => row.no)
      .filter((no) => no <= this.cursor && !this.tickets.has(no) && !this.rejected.has(no));
  }

  /** 隔一轮事件循环再拒绝：写失败就不歇地重试时，判题的定时器也有机会执行。 */
  private refuse(): Promise<never> {
    this.refused += 1;
    return new Promise((_, reject) => {
      setImmediate(() => {
        reject(new Error('数据库连接断开'));
      });
    });
  }
}
