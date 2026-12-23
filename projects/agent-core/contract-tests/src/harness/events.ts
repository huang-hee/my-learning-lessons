import { isDeepStrictEqual } from 'node:util';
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
      // 每隔一会儿检查一次有没有必要继续等，让明显卡住的实现尽快失败
      item = await stream.next(Math.max(Math.min(deadline - Date.now(), stream.watchdogMs()), 1));
    } catch (error) {
      if (!(error instanceof SseTimeoutError)) throw error;
      if (Date.now() >= deadline) {
        throw new Error(describeTimeout(stream, events, timeoutMs), {
          cause: error,
        });
      }
      const reason = await stream.watchdog?.();
      // 已经收到过事件时不会是 queued，说明里不用写收到了什么
      if (reason !== undefined) throw new Error(reason, { cause: error });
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

/** 序号从 first 开始连续递增，没有重复和遗漏。what 说明是哪些事件。 */
export function expectContiguous(
  events: readonly Pick<RunEvent, 'seq'>[],
  first = 1,
  what = '事件',
): void {
  const seqs = events.map((event) => event.seq);
  const at = seqs.findIndex((seq, index) => seq !== first + index);
  if (at === -1) return;
  expect.fail(
    `${what}的序号应从 ${first} 开始，每个加 1，不缺、不重、不乱序\n` +
      `期望：第 ${at + 1} 个事件的序号是 ${first + at}\n` +
      `实际：${describeBreak(seqs, at, first + at)}`,
  );
}

/** 两次读到的事件应当完全相同。几千条里差一条也只说第一处不同在哪，不把两边都打印出来。 */
export function expectSameEvents(actual: RunEvent[], wanted: RunEvent[], what: string): void {
  expectContiguous(actual, wanted[0]?.seq, what);
  const at = wanted.findIndex((event, index) => !isDeepStrictEqual(actual[index], event));
  if (at === -1 && actual.length === wanted.length) return;
  const index = at === -1 ? wanted.length : at;
  expect.fail(
    `${what}和实时收到的不一样，第一处在第 ${index + 1} 条\n` +
      `期望：共 ${wanted.length} 条，第 ${index + 1} 条${describeEvent(wanted[index])}\n` +
      `实际：共 ${actual.length} 条，第 ${index + 1} 条${describeEvent(actual[index])}`,
  );
}

function describeEvent(event: RunEvent | undefined): string {
  return event === undefined ? '没有' : `是 ${JSON.stringify(event).slice(0, 300)}`;
}

function describeBreak(seqs: number[], at: number, want: number): string {
  const seq = seqs[at]!;
  const where = at === 0 ? `第一个事件的序号是 ${seq}` : `${seqs[at - 1]} 后面收到的是 ${seq}`;
  if (seqs.slice(0, at).includes(seq)) return `${where}，这个序号前面已经收到过`;
  if (seq < want) return `${where}，它不该在这里出现`;
  const late = seqs.indexOf(want, at);
  if (late !== -1) return `${where}，${want} 到第 ${late + 1} 个才收到，顺序乱了`;
  const next = seq - 1;
  return `${where}，缺了 ${next === want ? want : `${want} 到 ${next}`}`;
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

/** 第一个这种类型的事件；没有时判失败，并列出实际收到的事件类型。 */
export function firstOf(events: RunEvent[], type: string): RunEvent {
  const found = events.find((event) => event.type === type);
  expect(found, `应有 ${type} 事件，实际收到：${typesOf(events).join(', ')}`).toBeDefined();
  return found!;
}
