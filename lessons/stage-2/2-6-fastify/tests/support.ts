// 判题共用的工具。前半部分（等待、清理、没人接住的错误、由用例控制的模型）和 2.5 的判题相同。
import { existsSync } from 'node:fs';
import { request, type Agent } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach } from 'vitest';
import type * as AppModule from '../solution/src/app.ts';
import type { ChatModel, ChatTurn } from '../solution/src/model.ts';
import type { SessionRow } from '../solution/src/sessions.ts';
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

// ---------- 用学习者的 buildApp 组装服务 ----------

export const KEYS = { a: 'key-a', b: 'key-b' } as const; // secrets-scan: allow
export const AUTH = { authorization: `Bearer ${KEYS.a}` };

/** 判题用的会话：每一行都带着存储层多出来的列，响应里不该出现 */
export const ROWS: SessionRow[] = [
  {
    id: 'ses_a1',
    owner_id: 'user_a',
    title: '用户 a 的会话',
    created_at: '2026-01-02T03:04:05.678Z',
    updated_at: '2026-01-03T03:04:05.678Z',
    prompt_tokens: 1234,
    api_key_hash: 'e3b0c44298fc1c149afbf4c8996fb924',
  },
  {
    id: 'ses_b1',
    owner_id: 'user_b',
    title: '用户 b 的会话',
    created_at: '2026-01-02T03:04:05.678Z',
    updated_at: '2026-01-02T03:04:05.678Z',
  },
];

export interface JudgeApp {
  app: FastifyInstance;
  /** 日志的每一行（JSON 已解析） */
  logs: Record<string, unknown>[];
}

export async function buildJudgeApp(model: ChatModel): Promise<JudgeApp> {
  const file = join(target, 'src', 'app.ts');
  check(existsSync(file), '找不到 src/app.ts', '有 src/app.ts', '没有这个文件');
  const { buildApp } = (await import(file)) as typeof AppModule;
  const logs: Record<string, unknown>[] = [];
  const byId = new Map(ROWS.map((row) => [row.id, row]));
  const app = buildApp({
    model,
    sessions: { get: (id) => Promise.resolve(byId.get(id) ?? null) },
    apiKeys: new Map([
      [KEYS.a, 'user_a'],
      [KEYS.b, 'user_b'],
    ]),
    logger: {
      level: 'info',
      stream: {
        write(line: string) {
          logs.push(JSON.parse(line) as Record<string, unknown>);
        },
      },
    },
  });
  cleanups.push(() => void app.close());
  await app.ready();
  return { app, logs };
}

export interface StreamClient {
  status: number | undefined;
  headers: Record<string, unknown>;
  text: string;
  events: SseEvent[];
  ended: boolean;
  /** 断开连接（模拟客户端关掉页面） */
  abort(): void;
}

/**
 * 用 inject 发 POST /api/chat，边收边用 1.4 的解析器解析。
 * payloadAsStream 让 inject 拿到响应头就返回，响应体逐片读；signal 取消时，服务端看到的是连接断开。
 */
export function injectChat(
  app: FastifyInstance,
  messages: ChatTurn[] = [{ role: 'user', content: '你好' }],
): StreamClient {
  const parser = new SseParser();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const controller = new AbortController();
  const client: StreamClient = {
    status: undefined,
    headers: {},
    text: '',
    events: [],
    ended: false,
    abort: () => controller.abort(),
  };
  app
    .inject({
      method: 'POST',
      url: '/api/chat',
      headers: AUTH,
      payload: { messages },
      payloadAsStream: true,
      signal: controller.signal,
    })
    .then((response) => {
      client.status = response.statusCode;
      client.headers = response.headers;
      const body = response.stream();
      body.on('data', (chunk: Buffer) => {
        const text = decoder.decode(chunk, { stream: true });
        client.text += text;
        client.events.push(...parser.push(text));
      });
      body.on('end', () => (client.ended = true));
      body.on('error', () => (client.ended = true));
    })
    .catch(() => (client.ended = true));
  cleanups.push(() => controller.abort());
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
  if (client.status === undefined) return '还没有收到响应（连响应头都没有）';
  const header = client.headers['content-type'];
  const type = typeof header === 'string' ? header : '（没有）';
  const body = client.text === '' ? '（还没有内容）' : JSON.stringify(client.text.slice(0, 300));
  return `状态码 ${client.status}，Content-Type ${type}，收到的内容：${body}`;
}

/** 错误响应体里的 error.code */
export function errorCode(body: string): unknown {
  try {
    return (JSON.parse(body) as { error?: { code?: unknown } } | null)?.error?.code;
  } catch {
    return undefined;
  }
}

/** 注册清理：用例结束时执行 */
export function onCleanup(cleanup: () => void): void {
  cleanups.push(cleanup);
}

/** 让服务真的监听一个系统分配的端口：断开连接、关闭这类行为 inject 模拟不出来 */
export async function listen(app: FastifyInstance): Promise<number> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  return (app.server.address() as AddressInfo).port;
}

/** 通过真实的 TCP 连接发 POST /api/chat，边收边用 1.4 的解析器解析；abort() 断开连接 */
export function postChat(port: number, agent: Agent | false = false): StreamClient {
  const parser = new SseParser();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const client: StreamClient = {
    status: undefined,
    headers: {},
    text: '',
    events: [],
    ended: false,
    abort: () => req.destroy(),
  };
  const req = request(
    {
      host: '127.0.0.1',
      port,
      path: '/api/chat',
      method: 'POST',
      agent,
      headers: { ...AUTH, 'content-type': 'application/json' },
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
      res.on('error', () => (client.ended = true));
    },
  );
  req.on('error', () => (client.ended = true));
  req.end(JSON.stringify({ messages: [{ role: 'user', content: '你好' }] }));
  cleanups.push(() => req.destroy());
  return client;
}

/** 路由还没写时，几条要求会因为同一个原因失败：先统一说明，不让它们各说各的 */
export async function requireChatRoute(app: FastifyInstance): Promise<void> {
  const reply = await app.inject({ method: 'POST', url: '/api/chat', headers: AUTH, payload: {} });
  check(
    !(reply.statusCode === 404 && reply.body.includes('not found')),
    '还没有 POST /api/chat 这个路由：先按第 1 步写好 routes/chat.ts，并在 buildApp 里以 /api 为前缀注册它',
    'POST /api/chat 存在',
    `${reply.statusCode} ${reply.body.slice(0, 120)}`,
  );
}

/** 每次调用都马上给出一片「好」然后结束，记下被调用了几次 */
export function quickModel(): { model: ChatModel; readonly calls: number } {
  const state = { calls: 0 };
  const model: ChatModel = async function* () {
    state.calls += 1;
    await Promise.resolve();
    yield '好';
  };
  return Object.assign(state, { model });
}
