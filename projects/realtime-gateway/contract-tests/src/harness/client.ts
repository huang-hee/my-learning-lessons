// 测试用的客户端：换票据、握手、收发消息、等某条消息。每条收到的消息都按规格的 JSON Schema 校验。
// 失败说明按「说明 / 期望 / 实际」三段写，判题命令会把它们分开显示。
import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { onTestFinished } from 'vitest';
import WebSocket from 'ws';
import { KEY_A, type Gateway } from './gateway.ts';
import { schemas, violation } from './spec.ts';

export const WAIT_MS = 5000;

// region 失败说明
export class Failure extends Error {}

/** 抛出三段式的失败说明 */
export function fail(explain: string, expected: string, actual: string): never {
  throw new Failure(`${explain}\n期望：${expected}\n实际：${actual}`);
}

/** 起始代码里还没实现的部分会在说明里写「第 N 步还没完成」，直接告诉学习者 */
export function notYet(message: string): string | null {
  return /第 \d+ 步还没完成/.test(message) ? `这个功能还没实现：${message}` : null;
}

export function short(value: unknown, max = 300): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === undefined) return '（空）';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
// endregion 失败说明

// region 消息类型
export type ServerMessage = { type: string; id?: string; [field: string]: unknown };
export interface EventMessage {
  type: 'event';
  id: string;
  seq: number;
  event: string;
  at: string;
  data: Record<string, unknown>;
}
// endregion 消息类型

// region HTTP
export interface HttpResult {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

export async function http(
  gateway: Gateway,
  method: string,
  path: string,
  init: RequestInit = {},
): Promise<HttpResult> {
  const timeoutMs = WAIT_MS * 2;
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${gateway.url}${path}`, {
      ...init,
      method,
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await response.text();
  } catch (error) {
    const timedOut = (error as Error).name === 'TimeoutError';
    if (!timedOut) await gateway.crash.throwIfExited();
    fail(
      timedOut
        ? `网关 ${timeoutMs / 1000} 秒没有回应 HTTP 请求：主线程可能被占住了（比如某个循环一直没有前进）`
        : '发 HTTP 请求时网关断开了连接，网关还在运行',
      `${method} ${path} 收到响应`,
      timedOut
        ? `${timeoutMs / 1000} 秒内没有响应${gatewayNotes(gateway)}`
        : `${describeError(error)}${gatewayNotes(gateway)}`,
    );
  }
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // 不是 JSON 时保留文本
  }
  return { status: response.status, headers: response.headers, body, text };
}

/** 网络错误的原因：fetch 只说 fetch failed，具体原因（如 ECONNREFUSED）在 cause 里 */
function describeError(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  if (typeof cause?.code === 'string') return cause.code;
  if (typeof cause?.message === 'string') return cause.message;
  return (error as Error).message;
}

/**
 * 网关最近的几行输出（判题把 LOG_LEVEL 设为 warn，所以只有警告、错误和 console.error）。
 * 等不到某个结果时附在「实际」后面，网关自己说了什么一眼能看到
 */
export function gatewayNotes(gateway: Gateway, count = 3): string {
  const lines = gateway
    .logs()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(-count)
    .map((line) => {
      try {
        const entry = JSON.parse(line) as { msg?: unknown; err?: unknown };
        if (typeof entry.msg === 'string')
          return typeof entry.err === 'string' ? `${entry.msg}（${entry.err}）` : entry.msg;
      } catch {
        // 不是 JSON 的输出原样显示
      }
      return line;
    });
  return lines.length === 0
    ? ''
    : `；网关最近的输出：${lines.map((line) => short(line, 200)).join(' / ')}`;
}

function errorMessageOf(body: unknown): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === 'string' ? message : short(body);
}

export interface RawResponse {
  status: number;
  /** 响应头，名字是小写的 */
  headers: Record<string, string>;
  body: unknown;
}

/**
 * 一条原始的 TCP 连接，请求可以分几次发：检查「请求还没发完时网关怎么处理」。
 * response() 等到一个完整的响应；连接被关掉、或者等满 timeoutMs 还没有时，返回一句说明。
 * waitClosed() 等网关关掉这条连接（测试这一侧不主动关）；到时间还开着时返回 false
 */
export async function rawConnection(gateway: Gateway) {
  const { hostname, port } = new URL(gateway.url);
  const socket = connect(Number(port), hostname);
  socket.on('error', () => {});
  await once(socket, 'connect');
  onTestFinished(() => void socket.destroy());
  let received = Buffer.alloc(0);
  let closed = false;
  const closing = new Promise<void>((resolveClosed) => socket.once('close', () => resolveClosed()));
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  socket.on('data', (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
    notify();
  });
  socket.on('close', () => {
    closed = true;
    notify();
  });
  return {
    send(text: string): void {
      socket.write(text);
    },
    waitClosed(timeoutMs = WAIT_MS): Promise<boolean> {
      return Promise.race([closing.then(() => true), sleep(timeoutMs).then(() => false)]);
    },
    destroy(): void {
      socket.destroy();
    },
    response(timeoutMs = WAIT_MS): Promise<RawResponse | string> {
      return new Promise((resolveResponse) => {
        const done = (value: RawResponse | string) => {
          listeners.delete(check);
          clearTimeout(timer);
          resolveResponse(value);
        };
        const check = () => {
          const parsed = parseResponse(received, closed);
          if (parsed !== null) done(parsed);
          else if (closed)
            done(
              received.length === 0
                ? '连接被关掉了，没有响应'
                : `响应不完整：${short(received.toString('utf8'))}`,
            );
        };
        const timer = setTimeout(() => done(`${timeoutMs / 1000} 秒内没有响应`), timeoutMs);
        listeners.add(check);
        check();
      });
    },
  };
}

/** 从收到的字节里解析一个完整的 HTTP 响应；还不完整时返回 null */
function parseResponse(data: Buffer, closed: boolean): RawResponse | null {
  const end = data.indexOf('\r\n\r\n');
  if (end === -1) return null;
  const [statusLine = '', ...lines] = data.subarray(0, end).toString('latin1').split('\r\n');
  const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(statusLine)?.[1] ?? 0);
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon > 0)
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  let rest = data.subarray(end + 4);
  let raw: Buffer;
  if (headers['transfer-encoding'] === 'chunked') {
    const chunks: Buffer[] = [];
    for (;;) {
      const lineEnd = rest.indexOf('\r\n');
      if (lineEnd === -1) return null;
      const size = parseInt(rest.subarray(0, lineEnd).toString('latin1'), 16);
      if (size === 0) break;
      if (rest.length < lineEnd + 2 + size + 2) return null;
      chunks.push(rest.subarray(lineEnd + 2, lineEnd + 2 + size));
      rest = rest.subarray(lineEnd + 2 + size + 2);
    }
    raw = Buffer.concat(chunks);
  } else if (headers['content-length'] !== undefined) {
    const length = Number(headers['content-length']);
    if (rest.length < length) return null;
    raw = rest.subarray(0, length);
  } else {
    if (!closed) return null;
    raw = rest;
  }
  const text = raw.toString('utf8');
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // 保留文本
  }
  return { status, headers, body };
}

/** 用密钥换一张票据；没换到时直接给出说明 */
export async function getTicket(gateway: Gateway, key: string = KEY_A): Promise<string> {
  const result = await http(gateway, 'POST', '/v1/tickets', {
    headers: { authorization: `Bearer ${key}` },
  });
  if (result.status !== 201) {
    const message = errorMessageOf(result.body);
    fail(
      notYet(message) ?? '用正确的密钥换票据没有成功',
      '201 和票据',
      `${result.status}：${message}`,
    );
  }
  const problem = violation(schemas.ticket, result.body);
  if (problem !== null)
    fail(
      '换票据的响应不符合规格',
      '{ ticket: "tkt_…", expires_at }',
      `${short(result.body)}（${problem}）`,
    );
  return (result.body as { ticket: string }).ticket;
}
// endregion HTTP

// region 握手
export type HandshakeResult =
  { ok: true; ws: WebSocket } | { ok: false; status: number; body: unknown };

/** 发起一次握手：成功返回连接，被拒绝时返回状态码和响应体 */
export function handshake(
  gateway: Gateway,
  query: string,
  options: { origin?: string; autoPong?: boolean } = {},
): Promise<HandshakeResult> {
  return new Promise((resolveResult, reject) => {
    const ws = new WebSocket(`${gateway.wsUrl}/v1/ws${query}`, {
      ...(options.origin === undefined ? {} : { origin: options.origin }),
      autoPong: options.autoPong ?? true,
      handshakeTimeout: WAIT_MS,
    });
    ws.once('open', () => resolveResult({ ok: true, ws }));
    ws.once('unexpected-response', (_req, res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => {
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // 保留文本
        }
        ws.terminate();
        resolveResult({ ok: false, status: res.statusCode ?? 0, body });
      });
    });
    ws.once('error', (error) => {
      gateway.crash
        .throwIfExited()
        .then(() => reject(new Failure(`握手时连接出错：${error.message}`)), reject);
    });
  });
}
// endregion 握手

// region 客户端
export class Client {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  readonly problems: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  pings = 0;
  #listeners = new Set<() => void>();
  #closeInfo: { code: number; reason: string } | null = null;
  readonly #gateway: Gateway;

  constructor(ws: WebSocket, gateway: Gateway) {
    this.ws = ws;
    this.#gateway = gateway;
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        this.problems.push('网关发来了二进制帧，规格只允许文本帧');
      } else {
        const text = (data as Buffer).toString('utf8');
        let message: unknown;
        try {
          message = JSON.parse(text);
        } catch {
          this.problems.push(`网关发来的消息不是 JSON：${short(text)}`);
        }
        if (message !== undefined) {
          const problem = violation(schemas.serverMessage, message);
          if (problem !== null)
            this.problems.push(`网关发来的消息不符合规格：${short(message)}（${problem}）`);
          this.messages.push(message as ServerMessage);
        }
      }
      this.#notify();
    });
    ws.on('ping', () => {
      this.pings += 1;
      this.#notify();
    });
    this.closed = new Promise((resolveClosed) => {
      ws.once('close', (code, reason) => {
        this.#closeInfo = { code, reason: reason.toString() };
        resolveClosed(this.#closeInfo);
        this.#notify();
      });
    });
    ws.on('error', () => {});
  }

  /** 换票据、握手，用例结束时自动关闭 */
  static async connect(
    gateway: Gateway,
    options: { key?: string; origin?: string; autoPong?: boolean } = {},
  ): Promise<Client> {
    const ticket = await getTicket(gateway, options.key);
    const result = await handshake(gateway, `?ticket=${encodeURIComponent(ticket)}`, options);
    if (!result.ok) {
      const message = errorMessageOf(result.body);
      fail(
        notYet(message) ?? '带有效票据的握手被拒绝了',
        '握手成功（101）',
        `${result.status}：${message}`,
      );
    }
    const client = new Client(result.ws, gateway);
    try {
      onTestFinished(() => client.ws.terminate());
    } catch {
      // 在 beforeAll 里建的连接：网关停止时一起断开
    }
    return client;
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  send(message: unknown): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** 网关最近的几行输出，附在失败说明的「实际」后面 */
  notes(): string {
    return gatewayNotes(this.#gateway);
  }

  get closeInfo(): { code: number; reason: string } | null {
    return this.#closeInfo;
  }

  // region 等待
  /** 等到 check 返回非 undefined 的值；超时、连接被关闭、收到不合规格的消息时给出说明 */
  until<T>(check: () => T | undefined, what: string, timeoutMs = WAIT_MS): Promise<T> {
    return new Promise((resolveValue, reject) => {
      const done = () => {
        this.#listeners.delete(evaluate);
        clearTimeout(timer);
      };
      const evaluate = () => {
        try {
          if (this.problems.length > 0) {
            done();
            reject(new Failure(`${this.problems[0]}\n期望：${what}\n实际：见上`));
            return;
          }
          const value = check();
          if (value !== undefined) {
            done();
            resolveValue(value);
            return;
          }
          if (this.#closeInfo !== null) {
            done();
            const { code, reason } = this.#closeInfo;
            const closed = new Failure(
              `等待的时候连接被关闭了\n期望：${what}\n实际：关闭码 ${code}${reason === '' ? '' : `（${reason}）`}，之前收到：${this.recent()}`,
            );
            // 1006 是连接没有正常关闭就断了，多半是网关退出了
            if (code !== 1006) reject(closed);
            else this.#gateway.crash.throwIfExited().then(() => reject(closed), reject);
          }
        } catch (error) {
          done();
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(
          new Failure(
            `等了 ${timeoutMs / 1000} 秒没有等到\n期望：${what}\n实际：最近收到的消息：${this.recent()}${this.notes()}`,
          ),
        );
      }, timeoutMs);
      this.#listeners.add(evaluate);
      evaluate();
    });
  }

  recent(count = 4): string {
    if (this.messages.length === 0) return '（什么都没收到）';
    return this.messages
      .slice(-count)
      .map((message) => short(message, 160))
      .join('，');
  }

  /** 这个订阅编号收到的消息 */
  of(id: string): ServerMessage[] {
    return this.messages.filter((message) => message.id === id);
  }

  eventsOf(id: string): EventMessage[] {
    return this.of(id).filter((message) => message.type === 'event') as unknown as EventMessage[];
  }

  /** 收到这个编号的 error 时立即失败，说明里带上网关给的原因 */
  #failOnError(id: string, what: string, after?: number): void {
    // 没指定从哪里看起时：这个编号已经 subscribed 过，之后的 error 是别的请求（如故意重复的订阅）引起的，不算
    if (after === undefined && this.of(id).some((message) => message.type === 'subscribed')) return;
    const error = this.messages
      .slice(after ?? 0)
      .find((message) => message.id === id && message.type === 'error');
    if (error === undefined) return;
    const message = typeof error['message'] === 'string' ? error['message'] : '';
    fail(
      notYet(message) ?? `订阅 ${id} 收到了 error`,
      what,
      `error ${String(error['code'])}：${message}`,
    );
  }

  /** 订阅并等到 subscribed */
  async subscribe(id: string, topic: string, lastSeq?: number): Promise<ServerMessage> {
    const from = this.messages.length;
    this.send({
      type: 'subscribe',
      id,
      topic,
      ...(lastSeq === undefined ? {} : { last_seq: lastSeq }),
    });
    const what = `订阅 ${topic} 后收到 subscribed`;
    return this.until(() => {
      this.#failOnError(id, what, from);
      return this.messages
        .slice(from)
        .find((message) => message.id === id && message.type === 'subscribed');
    }, what);
  }

  /** 发出订阅，等这个编号的第一条回复（期望是 error） */
  async subscribeExpectingError(
    id: string,
    topic: unknown,
    lastSeq?: unknown,
  ): Promise<ServerMessage> {
    const from = this.messages.length;
    this.send({
      type: 'subscribe',
      id,
      topic,
      ...(lastSeq === undefined ? {} : { last_seq: lastSeq }),
    });
    return this.until(
      () => this.messages.slice(from).find((message) => message.id === id),
      `订阅 ${String(topic)} 后收到回复`,
    );
  }

  /** 等到这个订阅收到序号为 seq 的事件 */
  waitSeq(id: string, seq: number, timeoutMs = WAIT_MS): Promise<EventMessage[]> {
    const what = `订阅 ${id} 收到序号 ${seq} 的事件`;
    return this.waitEvents(
      id,
      (events) => events.some((event) => event.seq >= seq),
      what,
      timeoutMs,
    );
  }

  /** 等到这个订阅收到的事件满足 done；订阅先结束了就立即失败，不等满 */
  waitEvents(
    id: string,
    done: (events: EventMessage[]) => boolean,
    what: string,
    timeoutMs = WAIT_MS,
  ): Promise<EventMessage[]> {
    return this.until(
      () => {
        this.#failOnError(id, what);
        const end = this.of(id).find(
          (message) => message.type === 'unsubscribed' || message.type === 'resync_required',
        );
        const events = this.eventsOf(id);
        if (done(events)) return events;
        if (end !== undefined)
          fail(`订阅 ${id} 提前结束了`, what, `${short(end)}，之前收到的序号：${seqList(events)}`);
        return undefined;
      },
      what,
      timeoutMs,
    );
  }

  /** 等到这个订阅的结束消息（unsubscribed 或 resync_required） */
  waitEnd(id: string, timeoutMs = WAIT_MS): Promise<ServerMessage> {
    return this.until(
      () =>
        this.of(id).find(
          (message) => message.type === 'unsubscribed' || message.type === 'resync_required',
        ),
      `订阅 ${id} 的 unsubscribed`,
      timeoutMs,
    );
  }

  /** 发 ping 等 pong：在这之前网关发出的消息都已经收到了 */
  async roundTrip(): Promise<void> {
    const before = this.messages.filter((message) => message.type === 'pong').length;
    this.send({ type: 'ping' });
    await this.until(
      () =>
        this.messages.filter((message) => message.type === 'pong').length > before
          ? true
          : undefined,
      '发 ping 后收到 pong',
    );
  }
  // endregion 等待
}
// endregion 客户端

export function seqList(events: readonly { seq: number }[]): string {
  if (events.length === 0) return '（没有）';
  const seqs = events.map((event) => event.seq);
  return seqs.length > 12
    ? `${seqs.slice(0, 6).join('、')}…${seqs.slice(-4).join('、')}（共 ${seqs.length} 个）`
    : seqs.join('、');
}

/** 检查一个订阅收到的事件序号从 from 开始、连续、不重复，到 to 为止 */
export function expectContiguous(
  events: readonly { seq: number }[],
  from: number,
  to: number,
  who: string,
): void {
  const ok =
    events.length === to - from + 1 && events.every((event, index) => event.seq === from + index);
  if (!ok)
    fail(`${who}收到的事件序号不对：要连续、不重复、不缺`, `${from} 到 ${to}`, seqList(events));
}
