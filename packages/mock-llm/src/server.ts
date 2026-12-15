import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildCompletion, buildStreamPlan, CREATED, type Chunk } from './chunks.ts';
import { parseChatRequest, RequestError } from './request.ts';
import type { Reply } from './scenarios.ts';

export interface MockLlmOptions {
  /** 0 表示由系统分配空闲端口，测试里并行启动多个实例时用。默认 0。 */
  port?: number;
  /** 默认只监听本机。 */
  host?: string;
}

export interface MockLlmServer {
  /** 如 `http://127.0.0.1:4010` */
  url: string;
  /** 兼容 OpenAI 的接口前缀，如 `http://127.0.0.1:4010/v1`，可直接作为 LLM_BASE_URL。 */
  baseUrl: string;
  port: number;
  close(): Promise<void>;
}

/** 最多保留多少个最近收到的请求体，够测试查询，又不会无限增长；超出时丢掉最早的。 */
const MAX_RECORDED_REQUESTS = 500;

/** 测试辅助接口用到的状态，每个实例一份。 */
interface MockState {
  /** 正在输出（或挂起）的请求：键是请求序号，值是最后一条 user 消息的文字。 */
  active: Map<number, string>;
  /** 最近收到的请求体，按到达顺序，带最后一条 user 消息的文字以便按标记查找。 */
  recorded: { lastUserText: string; body: unknown }[];
}

export async function startMockLlm(options: MockLlmOptions = {}): Promise<MockLlmServer> {
  const state: MockState = { active: new Map(), recorded: [] };
  const server = createServer((request, response) => {
    handle(request, response, state).catch((error: unknown) => {
      if (!response.headersSent) {
        sendError(response, 500, 'server_error', null, String(error));
      } else {
        response.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const { address, port } = server.address() as AddressInfo;
  const host = address.includes(':') ? `[${address}]` : address;
  const url = `http://${host}:${port}`;
  return {
    url,
    baseUrl: `${url}/v1`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        // hang 场景的连接永远不会自己结束，关闭时要主动断开
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const path = url.pathname;

  if (request.method === 'GET' && path === '/healthz') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }
  // 测试用：查询还没结束的请求数，验证调用方取消任务后是否真的断开了模型请求
  if (request.method === 'GET' && path === '/_mock/active') {
    const needle = url.searchParams.get('contains') ?? '';
    const count = [...state.active.values()].filter((text) => text.includes(needle)).length;
    sendJson(response, 200, { active: count });
    return;
  }
  // 测试用：查看最近收到的请求体（最多保留最近 500 个，含返回 400 的），
  // 验证调用方按规格组织了请求（如带上 stream_options.include_usage）
  if (request.method === 'GET' && path === '/_mock/requests') {
    const needle = url.searchParams.get('contains') ?? '';
    const requests = state.recorded
      .filter((item) => item.lastUserText.includes(needle))
      .map((item) => item.body);
    sendJson(response, 200, { requests });
    return;
  }
  if (request.method === 'GET' && path === '/v1/models') {
    sendJson(response, 200, {
      object: 'list',
      data: [{ id: 'mock', object: 'model', created: CREATED, owned_by: 'mock-llm' }],
    });
    return;
  }
  if (request.method === 'POST' && path === '/v1/chat/completions') {
    await handleChat(request, response, state);
    return;
  }
  sendError(
    response,
    404,
    'invalid_request_error',
    'not_found',
    `没有这个接口：${request.method} ${path}`,
  );
}

let requestCounter = 0;

async function handleChat(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState,
): Promise<void> {
  // 先挂上监听：读请求体期间调用方就断开的话，'close' 已经发生，之后再挂就收不到了
  let clientGone = false;
  response.once('close', () => {
    clientGone = true;
  });

  let body: unknown;
  let parsed;
  try {
    body = await readJson(request);
    parsed = parseChatRequest(body);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    // 返回 400 的请求也记下来：调用方查请求记录时，能看到自己的请求到了、只是格式不对
    record(state, lastUserTextOf(body), body);
    sendError(response, 400, 'invalid_request_error', error.code, error.message);
    return;
  }

  record(state, parsed.lastUserText, body);
  if (clientGone) return;

  const requestId = (requestCounter += 1);
  state.active.set(requestId, parsed.lastUserText);
  response.once('close', () => state.active.delete(requestId));

  const reply = parsed.scenario.reply(parsed.context);
  if (reply.type === 'error') {
    sendReplyError(response, reply);
    return;
  }
  if (reply.type === 'hang') {
    response.writeHead(200, {
      'Content-Type': parsed.stream ? 'text/event-stream' : 'application/json',
    });
    response.flushHeaders();
    return;
  }
  if (!parsed.stream) {
    if (reply.type === 'stream_cut') {
      response.destroy();
      return;
    }
    sendJson(response, 200, buildCompletion(parsed, reply));
    return;
  }

  const plan = buildStreamPlan(parsed, reply);
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  await writeChunks(response, plan.chunks, plan.intervalMs, () => clientGone);
  if (clientGone) return;
  if (plan.cut) {
    response.destroy();
    return;
  }
  response.end('data: [DONE]\n\n');
}

async function writeChunks(
  response: ServerResponse,
  chunks: Chunk[],
  intervalMs: number,
  isClientGone: () => boolean,
) {
  for (const [index, chunk] of chunks.entries()) {
    if (index > 0) await sleep(intervalMs);
    // 调用方中途断开（如任务被取消）时不再继续写
    if (isClientGone()) return;
    // 等数据交给系统再写下一片：stream-cut 场景紧接着断开连接，不等的话最后一片可能丢
    await new Promise<void>((resolve) => {
      response.write(`data: ${JSON.stringify(chunk)}\n\n`, () => resolve());
    });
  }
}

function sendReplyError(response: ServerResponse, reply: Extract<Reply, { type: 'error' }>) {
  if (reply.retryAfterSeconds !== undefined) {
    response.setHeader('Retry-After', String(reply.retryAfterSeconds));
  }
  sendError(response, reply.status, reply.errorType, reply.code, reply.message);
}

function sendError(
  response: ServerResponse,
  status: number,
  type: string,
  code: string | null,
  message: string,
) {
  sendJson(response, status, { error: { message, type, param: null, code } });
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  response.end(text);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new RequestError('invalid_json', '请求体不是合法的 JSON');
  }
}

function record(state: MockState, lastUserText: string, body: unknown): void {
  state.recorded.push({ lastUserText, body });
  if (state.recorded.length > MAX_RECORDED_REQUESTS) state.recorded.shift();
}

/** 请求不合法时尽量取出最后一条用户消息的文字，便于按标记查找；取不到时为空字符串。 */
function lastUserTextOf(body: unknown): string {
  const messages = (body as { messages?: unknown } | undefined)?.messages;
  if (!Array.isArray(messages)) return '';
  const last = messages.findLast(
    (message: unknown) => (message as { role?: unknown } | null)?.role === 'user',
  ) as { content?: unknown } | undefined;
  return typeof last?.content === 'string' ? last.content : '';
}
