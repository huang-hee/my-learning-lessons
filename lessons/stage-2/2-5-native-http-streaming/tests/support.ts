import { existsSync } from 'node:fs';
import { request, type Agent, type IncomingHttpHeaders } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, beforeEach } from 'vitest';
import type { ChatModel, ChatTurn } from '../solution/src/model.ts';
import type * as ServerModule from '../solution/src/server.ts';
import { SseParser, type SseEvent } from './sse-parser.ts';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 等「应该很快发生」的事情最多等多久。正确的代码几毫秒就做到，留足慢机器的余量 */
export const WAIT_MS = 2000;

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (ok) return;
  // 有错误没人接住时，它才是根本原因：几条要求给出同一个说明
  throwIfUnhandled();
  throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 每 5 毫秒看一次条件，满足就返回 true，到时间还不满足返回 false */
export async function waitFor(condition: () => boolean, ms = WAIT_MS): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) return false;
    await sleep(5);
  }
  return true;
}

// ---------- 每条用例结束时的清理，以及没人接住的错误 ----------

const cleanups: (() => void)[] = [];
const unhandled: unknown[] = [];
const record = (error: unknown) => unhandled.push(error);

beforeEach(() => {
  unhandled.length = 0;
  process.on('unhandledRejection', record);
  process.on('uncaughtException', record);
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  // 等清理触发的 close 事件、被取消的生成器都跑完，再看有没有没人接住的错误
  await sleep(20);
  process.off('unhandledRejection', record);
  process.off('uncaughtException', record);
  throwIfUnhandled();
});

function throwIfUnhandled(): void {
  const [first] = unhandled;
  if (first !== undefined) {
    unhandled.length = 0;
    const text = first instanceof Error ? `${first.name}：${first.message}` : inspect(first);
    throw new Error(
      '处理请求时有错误没人接住（unhandledRejection 或 uncaughtException）。在真正运行的服务里，' +
        'Node 默认会让整个进程退出，所有人的连接一起断开\n' +
        '期望：async 处理函数的错误都被 catch 接住，事件回调里不抛错\n' +
        `实际：${text}`,
    );
  }
}

// ---------- 启动学习者的服务 ----------

export async function loadServer(): Promise<typeof ServerModule> {
  const file = join(target, 'src', 'server.ts');
  check(existsSync(file), '找不到 src/server.ts', '有 src/server.ts', '没有这个文件');
  return (await import(file)) as typeof ServerModule;
}

export async function startServer(
  options: ServerModule.ChatServerOptions,
): Promise<{ chat: ServerModule.ChatServer; port: number }> {
  const { createChatServer } = await loadServer();
  const chat = createChatServer(options);
  const { server } = chat;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  // 不管学习者的 close() 写成什么样，判题结束都不留监听端口和连接
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { chat, port: (server.address() as AddressInfo).port };
}

// ---------- 由用例控制的模型 ----------

export interface ControlledModel {
  model: ChatModel;
  /** 模型被调用的次数 */
  readonly calls: number;
  /** 已经交出去的片数 */
  readonly pulls: number;
  /** 生成器的 finally 已经执行 */
  readonly finished: boolean;
  readonly signal: AbortSignal | undefined;
  readonly messages: ChatTurn[] | undefined;
  push(...texts: string[]): void;
  fail(error: Error): void;
  end(): void;
}

type Item = { text: string } | { error: Error } | { end: true };

/** 用例调用 push 才交出下一片；没有内容时等着，signal 取消时立刻结束 */
export function controlledModel(): ControlledModel {
  const queue: Item[] = [];
  const waiters = new Set<() => void>();
  const state = {
    calls: 0,
    pulls: 0,
    finished: false,
    signal: undefined as AbortSignal | undefined,
    messages: undefined as ChatTurn[] | undefined,
  };
  const wake = () => {
    for (const resolve of waiters) resolve();
    waiters.clear();
  };
  const add = (item: Item) => {
    queue.push(item);
    wake();
  };

  const model: ChatModel = async function* (messages, signal) {
    state.calls += 1;
    state.signal = signal;
    state.messages = messages;
    try {
      while (true) {
        while (queue.length === 0) {
          signal.throwIfAborted();
          await new Promise<void>((resolve) => {
            waiters.add(resolve);
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }
        const item = queue.shift() as Item;
        if ('error' in item) throw item.error;
        if ('end' in item) return;
        state.pulls += 1;
        yield item.text;
      }
    } finally {
      state.finished = true;
    }
  };
  // 用例结束时让还在等的模型结束，不留悬着的 Promise
  cleanups.push(() => add({ end: true }));

  return Object.assign(state, {
    model,
    push: (...texts: string[]) => texts.forEach((text) => add({ text })),
    fail: (error: Error) => add({ error }),
    end: () => add({ end: true }),
  });
}

/** 按顺序交出给定的几片，然后结束 */
export function fixedModel(pieces: readonly string[]): ChatModel {
  return async function* () {
    for (const piece of pieces) {
      await Promise.resolve();
      yield piece;
    }
  };
}

// ---------- 客户端 ----------

export const CHAT_BODY = JSON.stringify({ messages: [{ role: 'user', content: '你好' }] });

export interface StreamClient {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  /** 收到的全部原文 */
  text: string;
  /** 用 1.4 的解析器解析出的事件 */
  events: SseEvent[];
  ended: boolean;
  /** 连接出错或被断开 */
  failed: boolean;
  destroy(): void;
}

/** 发一个 POST /api/chat，边收边用 1.4 的解析器解析 */
export function postChat(
  port: number,
  body = CHAT_BODY,
  agent: Agent | false = false,
): StreamClient {
  const parser = new SseParser();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const client: StreamClient = {
    status: undefined,
    headers: {},
    text: '',
    events: [],
    ended: false,
    failed: false,
    destroy: () => req.destroy(),
  };
  const req = request(
    {
      host: '127.0.0.1',
      port,
      path: '/api/chat',
      method: 'POST',
      agent,
      headers: { 'Content-Type': 'application/json' },
    },
    (res) => {
      client.status = res.statusCode;
      client.headers = res.headers;
      res.on('data', (chunk: Buffer) => {
        const text = decoder.decode(chunk, { stream: true });
        client.text += text;
        client.events.push(...parser.push(text));
      });
      res.on('end', () => (client.ended = true));
      res.on('error', () => (client.failed = true));
    },
  );
  req.on('error', () => (client.failed = true));
  req.end(body);
  cleanups.push(() => req.destroy());
  return client;
}

/** delta 事件里的文字；data 不是 {"text": "…"} 的记为 undefined */
export function deltaTexts(client: StreamClient): (string | undefined)[] {
  return client.events
    .filter((event) => event.event === 'delta')
    .map((event) => {
      try {
        const text = (JSON.parse(event.data) as { text?: unknown } | null)?.text;
        return typeof text === 'string' ? text : undefined;
      } catch {
        return undefined;
      }
    });
}

/** 失败说明里描述客户端收到了什么 */
export function describe(client: StreamClient): string {
  if (client.status === undefined) {
    return client.failed ? '连接出错，没有收到响应' : '还没有收到响应（连响应头都没有）';
  }
  const type = client.headers['content-type'] ?? '（没有）';
  const body = client.text === '' ? '（还没有内容）' : JSON.stringify(client.text.slice(0, 300));
  return `状态码 ${client.status}，Content-Type ${type}，收到的内容：${body}`;
}

/** 一次普通的请求，读完整个响应 */
export function postRaw(
  port: number,
  body: string,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    // 等不到回复时当作状态码 0，让用例给出能看懂的说明，而不是等到测试超时
    const timer = setTimeout(() => {
      req.destroy();
      resolve({ status: 0, headers: {}, body: `${WAIT_MS / 1000} 秒内没有收到回复` });
    }, WAIT_MS);
    const req = request(
      { host: '127.0.0.1', port, path: '/api/chat', method: 'POST', agent: false },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text });
        });
        res.on('error', reject);
      },
    );
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end(body);
  });
}

/** 错误响应体里的 error.code，不是这个格式时为 undefined */
export function errorCode(body: string): unknown {
  try {
    return (JSON.parse(body) as { error?: { code?: unknown } } | null)?.error?.code;
  } catch {
    return undefined;
  }
}

export interface RawConnection {
  socket: Socket;
  /** 收到的原文 */
  received: string;
  /** 对方关闭了连接 */
  closed: boolean;
}

/** 不经过 http 模块的原始 TCP 连接：请求怎么发、读不读，都由用例决定 */
export async function rawConnect(port: number): Promise<RawConnection> {
  const socket = connect(port, '127.0.0.1');
  const connection: RawConnection = { socket, received: '', closed: false };
  socket.setEncoding('latin1');
  socket.on('data', (chunk: string) => (connection.received += chunk));
  socket.on('end', () => (connection.closed = true));
  socket.on('close', () => (connection.closed = true));
  socket.on('error', () => (connection.closed = true));
  await new Promise((resolve) => socket.once('connect', resolve));
  cleanups.push(() => socket.destroy());
  return connection;
}
