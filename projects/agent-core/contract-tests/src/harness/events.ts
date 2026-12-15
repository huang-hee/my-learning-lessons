import { expect } from 'vitest';
import { QUEUED_LIMIT_MS, TERMINAL_EVENTS, type RunEvent } from './api.ts';
import { SseTimeoutError, type SseReader } from './sse.ts';
import { assertMatches, schemas } from './spec.ts';
import { describeStatus, parseBody } from './status.ts';

/** 把 SSE 消息解析成事件，并检查 SSE 的 id、event 字段与事件内容一致。 */
export function toEvent(item: {
  id: string | undefined;
  event: string | undefined;
  data: string;
}): RunEvent {
  let event: unknown;
  try {
    event = JSON.parse(item.data);
  } catch {
    throw new Error(
      `事件的 data 不是合法的 JSON（开头 200 字节）：${JSON.stringify(item.data.slice(0, 200))}`,
    );
  }
  assertMatches(schemas.event, event, '事件');
  const typed = event as RunEvent;
  expect(item.id, 'SSE 的 id 应等于事件序号').toBe(String(typed.seq));
  expect(item.event, 'SSE 的 event 应等于事件类型').toBe(typed.type);
  return typed;
}

/**
 * 读事件流的默认等待上限。规格允许任务创建后最多 5 秒才开始执行，这段排队时间要额外留出来；
 * 排队是否超时由看门狗判定，不靠这个上限。
 */
export const DEFAULT_READ_TIMEOUT_MS = 10_000 + QUEUED_LIMIT_MS;

export interface ReadOptions {
  until?: (event: RunEvent, all: RunEvent[]) => boolean;
  timeoutMs?: number;
  /** 每收到一个事件时调用，用来记录收到的时刻等。 */
  onEvent?: (event: RunEvent) => void;
}

/**
 * 从事件流里读事件，直到满足条件（返回已读到的全部事件）。
 * 连接被服务端关闭时停止；超时让用例失败，并说明已经收到了什么。
 */
export async function readEvents(
  stream: SseReader,
  options: ReadOptions = {},
): Promise<RunEvent[]> {
  if (stream.response.status !== 200) {
    const body = parseBody(await stream.response.clone().text());
    const detail = describeStatus(200, stream.response.status, body);
    throw new Error(stream.response.status === 501 ? detail : `事件流${detail}`);
  }
  const events: RunEvent[] = [];
  const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  let deadline = Date.now() + timeoutMs;
  for (;;) {
    let item;
    try {
      // 每次最多等 1 秒，中间检查一次有没有必要继续等，让明显卡住的实现尽快失败
      item = await stream.next(Math.max(Math.min(deadline - Date.now(), 1000), 1));
    } catch (error) {
      if (!(error instanceof SseTimeoutError)) throw error;
      if (Date.now() >= deadline) {
        throw new Error(describeTimeout(stream, events, timeoutMs), {
          cause: error,
        });
      }
      const reason = await stream.watchdog?.();
      if (reason !== undefined)
        throw new Error(`${reason}${describeReceived(events)}`, { cause: error });
      continue;
    }
    if (item === undefined) return events;
    if (item.kind !== 'event') continue;
    const event = toEvent(item);
    events.push(event);
    options.onEvent?.(event);
    if (options.until?.(event, events) === true) return events;
    // 终态之后不会再有事件，只等服务端关闭连接：规格给的时限从终态事件算起，
    // 与之前已经等了多久无关，不能被前面排队、执行用掉的时间挤占
    if (TERMINAL_EVENTS.includes(event.type)) deadline = Date.now() + TERMINAL_CLOSE_MS;
  }
}

/** 读到服务端关闭连接为止；连接应当在终态事件之后关闭。 */
export async function readUntilClosed(
  stream: SseReader,
  options: Omit<ReadOptions, 'until'> = {},
): Promise<RunEvent[]> {
  const events = await readEvents(stream, options);
  const last = events.at(-1);
  if (last === undefined || !TERMINAL_EVENTS.includes(last.type)) {
    // 有没以空行结束的数据：多半是事件格式不对，而不是提前关闭
    const reason =
      stream.unparsedText === ''
        ? '服务端在终态事件之前关闭了事件流'
        : '连接关闭时还有没能解析成事件的数据（每条事件要以一个空行结束）';
    throw new Error(`${reason}${describeReceived(events)}` + unparsedSuffix(stream));
  }
  return events;
}

/** 规格：发出终态事件后，服务端必须在这个时间内关闭连接。 */
export const TERMINAL_CLOSE_MS = 5000;

function describeTimeout(stream: SseReader, events: RunEvent[], timeoutMs: number): string {
  const last = events.at(-1);
  if (last !== undefined && TERMINAL_EVENTS.includes(last.type)) {
    return (
      `终态事件之后服务端应关闭连接：已收到终态事件 seq=${last.seq}（${last.type}），` +
      `但 ${TERMINAL_CLOSE_MS} 毫秒内连接没有关闭` +
      unparsedSuffix(stream)
    );
  }
  return `等待事件流超时（${timeoutMs} 毫秒）${describeReceived(events)}` + unparsedSuffix(stream);
}

function describeReceived(events: RunEvent[]): string {
  const last = events.at(-1);
  return last === undefined
    ? '：还没有收到任何事件'
    : `：已收到 ${events.length} 个事件，最后一个是 seq=${last.seq}（${last.type}）`;
}

function unparsedSuffix(stream: SseReader): string {
  const text = stream.unparsedText;
  if (text === '') return '';
  const head = Buffer.from(text).subarray(0, 200).toString();
  return `；还有无法解析成事件的数据（开头 200 字节）：${JSON.stringify(head)}`;
}

/** 序号从 first 开始连续递增，没有重复和遗漏。 */
export function expectContiguous(events: RunEvent[], first = 1): void {
  expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => first + index));
}

/** 恰好一个终态事件，而且是最后一个。 */
export function expectSingleTerminalAtEnd(events: RunEvent[]): RunEvent {
  const terminals = events.filter((event) => TERMINAL_EVENTS.includes(event.type));
  expect(
    terminals.map((event) => event.type),
    '应恰好有一个终态事件',
  ).toHaveLength(1);
  expect(events.at(-1)?.type, '终态事件应是最后一个事件').toBe(terminals[0]?.type);
  return terminals[0]!;
}

export function typesOf(events: RunEvent[]): string[] {
  return events.map((event) => event.type);
}

export function ofType(events: RunEvent[], type: string): RunEvent[] {
  return events.filter((event) => event.type === type);
}
