import { randomUUID } from 'node:crypto';
import { STATUS_CODES, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Stage12ErrorCode, Stage12ErrorResponse, Stage12RequestContext } from '@mll/contracts';
import { WebSocket, WebSocketServer } from 'ws';
import { sha256 } from '../../../realtime-gateway/node/src/auth.ts';
import {
  parseClientMessage,
  type ClientMessage,
  type ServerMessage,
} from '../../../realtime-gateway/node/src/protocol.ts';
import { newTicket } from '../../../realtime-gateway/node/src/tickets.ts';
import { requestUrl } from './request.ts';

const MAX_CLIENT_FRAME_BYTES = 64 * 1024;
const MAX_UPSTREAM_FRAME_BYTES = 1024 * 1024;
const MAX_SUBSCRIPTIONS = 32;
const MAX_CONNECTIONS = 512;
const MAX_TICKETS = 4096;
const MAX_SUBJECT_CONNECTIONS = 32;
const MAX_SUBJECT_TICKETS = 64;
/** 没有到期时间的凭据也按这个间隔重新换票，撤销后最多再保留这么久。 */
const MAX_CONNECTION_MS = 15 * 60_000;
const CREDENTIAL_EXPIRED = 4401;
const TICKET_TTL_MS = 30_000;
const UPSTREAM_TIMEOUT_MS = 5_000;
const SESSION_NOTIFICATION_GRACE_MS = 150;
const SESSION_REPAIR_ATTEMPTS = 3;
const CLOSE_TIMEOUT_MS = 1_000;
const HEARTBEAT_MS = 30_000;

interface RealtimeOptions {
  realtimeUrl: string;
  apiKey: string;
  allowedOrigins: readonly string[];
  verifyInternal(request: IncomingMessage): boolean;
  /** 已授权的空会话返回 unmapped，归属不符或资源不存在返回 null。 */
  resolveTopic(
    context: Stage12RequestContext,
    topic: RealtimeTopic,
  ): RealtimeTopic | null | 'unmapped';
  resolveSessionRun(
    context: Stage12RequestContext,
    sessionId: string,
    runId: string,
  ): { question?: string } | null;
  ticketTtlMs?: number;
  maxConnectionMs?: number;
  maxBufferedBytes?: number;
  slowClientTimeoutMs?: number;
}

type RealtimeTopic = `run:${string}` | `session:${string}`;

export class RealtimeError extends Error {
  readonly status: number;
  readonly code: Stage12ErrorCode;
  readonly retryable: boolean;

  constructor(status: number, code: Stage12ErrorCode, message: string, retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

interface TicketEntry {
  context: Stage12RequestContext;
  origin: string | undefined;
  expiresAt: number;
}

function credentialExpiry(context: Stage12RequestContext): number {
  return context.credentialExpiresAt === undefined ? Infinity : context.credentialExpiresAt * 1000;
}

/** 一个租户最多占一半名额，一个用户另有更低的上限。 */
function checkShare(
  holders: Iterable<{ readonly context: Stage12RequestContext }>,
  { tenantId, subjectId }: Stage12RequestContext,
  total: number,
  perSubject: number,
): void {
  let tenant = 0;
  let subject = 0;
  for (const { context } of holders) {
    if (context.tenantId !== tenantId) continue;
    tenant += 1;
    if (context.subjectId === subjectId) subject += 1;
  }
  if (subject >= perSubject || tenant >= total / 2) {
    throw new RealtimeError(429, 'rate_limited', '实时连接数已达上限，请关闭不用的页面', true);
  }
}

function requestIdOf(request: IncomingMessage): string | undefined {
  const value = request.headers['x-request-id'];
  return typeof value === 'string' ? value : undefined;
}

function rejectUpgrade(
  socket: Duplex,
  error: RealtimeError,
  requestId: string = randomUUID(),
): void {
  const payload: Stage12ErrorResponse = {
    error: { code: error.code, message: error.message, requestId, retryable: error.retryable },
  };
  const body = JSON.stringify(payload);
  socket.end(
    `HTTP/1.1 ${error.status} ${STATUS_CODES[error.status]}\r\n` +
      'Connection: close\r\n' +
      'Cache-Control: no-store\r\n' +
      'Content-Type: application/json\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}

export function createRealtimeBridge(options: RealtimeOptions) {
  const server = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME_BYTES });
  const tickets = new Map<string, TicketEntry>();
  const peers = new Set<BridgePeer>();
  const allowedOrigins = new Set(options.allowedOrigins);
  const ticketTtlMs = options.ticketTtlMs ?? TICKET_TTL_MS;
  let closing = false;

  function checkOrigin(origin: string | undefined): void {
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      throw new RealtimeError(403, 'forbidden', '这个来源不能连接实时服务');
    }
  }

  function sweepTickets(now: number): void {
    for (const [hash, entry] of tickets) {
      if (entry.expiresAt <= now) tickets.delete(hash);
    }
  }

  const heartbeat = setInterval(() => {
    sweepTickets(Date.now());
    for (const peer of peers) peer.heartbeat();
  }, HEARTBEAT_MS).unref();

  server.on('wsClientError', (_error, socket, request) => {
    rejectUpgrade(
      socket,
      new RealtimeError(400, 'invalid_request', '无效的 WebSocket 握手'),
      requestIdOf(request),
    );
  });

  function issueTicket(
    context: Stage12RequestContext,
    origin: string | undefined,
  ): Promise<{ ticket: string; expires_at: string }> {
    return Promise.resolve().then(() => {
      checkOrigin(origin);
      if (!context.scopes.includes('runs:read')) {
        throw new RealtimeError(403, 'forbidden', '缺少实时读取权限');
      }
      const now = Date.now();
      if (credentialExpiry(context) <= now) {
        throw new RealtimeError(401, 'unauthorized', '访问令牌已过期');
      }
      sweepTickets(now);
      if (closing || tickets.size >= MAX_TICKETS) {
        throw new RealtimeError(503, 'upstream_unavailable', '实时服务暂不可用', true);
      }
      checkShare(tickets.values(), context, MAX_TICKETS, MAX_SUBJECT_TICKETS);
      const ticket = newTicket();
      const expiresAt = Math.min(now + ticketTtlMs, credentialExpiry(context));
      tickets.set(sha256(ticket), {
        context: { ...context, scopes: [...context.scopes] },
        origin,
        expiresAt,
      });
      return { ticket, expires_at: new Date(expiresAt).toISOString() };
    });
  }

  function handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    let requestId: string | undefined;
    try {
      const url = requestUrl(request);
      if (url?.pathname !== '/v1/ws') {
        throw new RealtimeError(404, 'not_found', '接口不存在');
      }
      if (!options.verifyInternal(request)) {
        throw new RealtimeError(401, 'unauthorized', '缺少可信的网关凭据');
      }
      requestId = requestIdOf(request);
      const origins = request.headersDistinct.origin;
      if (origins !== undefined && origins.length !== 1) {
        throw new RealtimeError(400, 'invalid_request', 'Origin 必须是单个来源');
      }
      const origin = origins?.[0];
      checkOrigin(origin);
      if (closing || peers.size >= MAX_CONNECTIONS) {
        throw new RealtimeError(503, 'upstream_unavailable', '实时服务暂不可用', true);
      }
      const ticket = url.searchParams.get('ticket') ?? '';
      const hash = sha256(ticket);
      const entry = tickets.get(hash);
      if (entry === undefined || entry.expiresAt <= Date.now()) {
        tickets.delete(hash);
        throw new RealtimeError(401, 'unauthorized', '短票无效、已过期或已经使用');
      }
      if (entry.origin !== origin) {
        throw new RealtimeError(403, 'forbidden', '握手来源与换票来源不同');
      }
      checkShare(peers, entry.context, MAX_CONNECTIONS, MAX_SUBJECT_CONNECTIONS);

      // ws 完成握手校验后同步回调。检查票据与删除之间没有异步步骤。
      server.handleUpgrade(request, socket, head, (ws) => {
        tickets.delete(hash);
        const peer = new BridgePeer(ws, entry.context, options, () => peers.delete(peer));
        peers.add(peer);
      });
    } catch (error) {
      const response =
        error instanceof RealtimeError
          ? error
          : new RealtimeError(400, 'invalid_request', '无效的 WebSocket 握手');
      rejectUpgrade(socket, response, requestId);
    }
  }

  return {
    issueTicket,
    handleUpgrade,
    notifySessionMapped(sessionId: string, runId: string): void {
      for (const peer of peers) peer.sessionStored(`session:${sessionId}`, runId);
    },
    close(): void {
      if (closing) return;
      closing = true;
      clearInterval(heartbeat);
      tickets.clear();
      for (const peer of peers) peer.close(1001, 'service shutting down');
      server.close();
    },
  };
}

type SubscribeMessage = Extract<ClientMessage, { type: 'subscribe' }>;
type EventMessage = Extract<ServerMessage, { type: 'event' }>;

interface SessionRepair {
  runId: string;
  attempts: number;
  timer: NodeJS.Timeout | undefined;
  upstreamId: string | undefined;
}

interface Subscription {
  message: SubscribeMessage;
  upstreamId: string;
  upstreamTopic: string | null;
  sent: boolean;
  confirmed: boolean;
  upstreamConfirmed: boolean;
  delivered: number;
  lastDeliveredRunId: string | undefined;
  waiting: { frame: EventMessage; bytes: number }[];
  waitTimer: NodeJS.Timeout | undefined;
  repair: SessionRepair | undefined;
}

class BridgePeer {
  readonly context: Stage12RequestContext;
  readonly #browser: WebSocket;
  readonly #expiresAt: number;
  readonly #expiryTimer: NodeJS.Timeout;
  readonly #options: RealtimeOptions;
  readonly #aborted = new AbortController();
  readonly #subscriptions = new Map<string, Subscription>();
  readonly #upstreamSubscriptions = new Map<string, Subscription>();
  readonly #maxBufferedBytes: number;
  #upstream: WebSocket | undefined;
  #opening = false;
  #alive = true;
  #nextUpstreamId = 0;
  #waitingBytes = 0;
  #slowTimer: NodeJS.Timeout | undefined;
  #closeTimer: NodeJS.Timeout | undefined;

  constructor(
    browser: WebSocket,
    context: Stage12RequestContext,
    options: RealtimeOptions,
    onClose: () => void,
  ) {
    this.#browser = browser;
    this.context = context;
    this.#options = options;
    const now = Date.now();
    this.#expiresAt = Math.min(
      credentialExpiry(context),
      now + (options.maxConnectionMs ?? MAX_CONNECTION_MS),
    );
    this.#expiryTimer = setTimeout(() => this.#expire(), this.#expiresAt - now).unref();
    this.#maxBufferedBytes = options.maxBufferedBytes ?? 256 * 1024;
    browser.on('message', (data, binary) =>
      this.#handleClient((data as Buffer).toString('utf8'), binary),
    );
    browser.on('error', () => this.close(1011, 'client connection error'));
    browser.on('pong', () => {
      this.#alive = true;
    });
    browser.once('close', () => {
      this.#dispose();
      clearTimeout(this.#closeTimer);
      onClose();
    });
  }

  heartbeat(): void {
    if (this.#browser.readyState !== WebSocket.OPEN) return;
    if (!this.#alive) {
      this.#browser.terminate();
      return;
    }
    this.#alive = false;
    this.#browser.ping();
  }

  sessionStored(topic: string, runId: string): void {
    if (this.#aborted.signal.aborted || this.#expired()) return;
    for (const subscription of this.#subscriptions.values()) {
      if (subscription.message.topicText !== topic) continue;
      if (subscription.upstreamTopic === null) this.#resolve(subscription);
      this.#flushSessionEvents(subscription);
      if (
        subscription.lastDeliveredRunId === runId ||
        this.#subscriptions.get(subscription.message.id) !== subscription
      )
        continue;
      if (subscription.repair === undefined) {
        subscription.repair = { runId, attempts: 0, timer: undefined, upstreamId: undefined };
      } else if (subscription.repair.runId !== runId) {
        // 游标连续，补齐最新一次提交也会补齐它之前的通知。
        subscription.repair.runId = runId;
        subscription.repair.attempts = 0;
      }
      this.#scheduleRepair(subscription);
    }
  }

  close(code: number, reason: string): void {
    if (this.#aborted.signal.aborted) return;
    this.#dispose();
    this.#browser.close(code, reason);
    this.#browser.resume();
    this.#closeTimer = setTimeout(() => this.#browser.terminate(), CLOSE_TIMEOUT_MS).unref();
  }

  // 计时器可能因事件循环繁忙而晚到，收发内容前再核对一次。
  #expired(): boolean {
    if (Date.now() < this.#expiresAt) return false;
    this.#expire();
    return true;
  }

  #expire(): void {
    this.close(CREDENTIAL_EXPIRED, 'credential expired');
  }

  #dispose(): void {
    this.#aborted.abort();
    clearTimeout(this.#expiryTimer);
    clearTimeout(this.#slowTimer);
    for (const subscription of this.#subscriptions.values()) this.#forget(subscription);
    this.#upstream?.terminate();
  }

  #handleClient(text: string, binary: boolean): void {
    if (this.#aborted.signal.aborted || this.#expired()) return;
    if (binary) {
      this.#send({ type: 'error', code: 'invalid_message', message: '只接受文本帧' });
      return;
    }
    const parsed = parseClientMessage(text);
    if (!parsed.ok) {
      this.#send({ type: 'error', id: parsed.id, code: parsed.code, message: parsed.message });
      return;
    }

    const message = parsed.message;
    switch (message.type) {
      case 'ping':
        this.#send({ type: 'pong' });
        break;
      case 'subscribe':
        this.#subscribe(message);
        break;
      case 'unsubscribe':
        this.#unsubscribe(message.id);
        break;
    }
  }

  #subscribe(message: SubscribeMessage): void {
    const { id, lastSeq } = message;
    if (this.#subscriptions.has(id)) {
      this.#send({
        type: 'error',
        id,
        code: 'duplicate_subscription',
        message: '这个订阅编号已经使用',
      });
      return;
    }
    if (this.#subscriptions.size >= MAX_SUBSCRIPTIONS) {
      this.#send({
        type: 'error',
        id,
        code: 'too_many_subscriptions',
        message: '订阅数量已达上限',
      });
      return;
    }

    const subscription: Subscription = {
      message,
      upstreamId: `sub-${++this.#nextUpstreamId}`,
      upstreamTopic: null,
      sent: false,
      confirmed: false,
      upstreamConfirmed: false,
      delivered: lastSeq,
      lastDeliveredRunId: undefined,
      waiting: [],
      waitTimer: undefined,
      repair: undefined,
    };
    this.#subscriptions.set(id, subscription);
    this.#resolve(subscription);
  }

  #resolve(subscription: Subscription): void {
    const {
      id,
      topic: { kind, id: resourceId },
      lastSeq,
    } = subscription.message;
    let topic;
    try {
      topic = this.#options.resolveTopic(this.context, `${kind}:${resourceId}`);
    } catch {
      this.#forget(subscription);
      this.#send({
        type: 'error',
        id,
        code: 'upstream_unavailable',
        message: '暂无法读取订阅权限',
      });
      return;
    }
    if (topic === null) {
      this.#forget(subscription);
      this.#send({ type: 'error', id, code: 'not_found', message: '订阅资源不存在' });
    } else if (topic === 'unmapped') {
      if (lastSeq === 0) {
        this.#confirm(subscription);
        return;
      }
      this.#forget(subscription);
      this.#send({ type: 'error', id, code: 'invalid_cursor', message: '空会话的游标应为 0' });
    } else {
      subscription.upstreamTopic = topic;
      if (this.#upstream?.readyState === WebSocket.OPEN) this.#activate(subscription);
      else if (!this.#opening) void this.#openUpstream();
    }
  }

  #confirm(subscription: Subscription): void {
    if (subscription.confirmed) return;
    subscription.confirmed = true;
    const { id, topicText, lastSeq } = subscription.message;
    this.#send({ type: 'subscribed', id, topic: topicText, last_seq: lastSeq });
  }

  #unsubscribe(id: string): void {
    const subscription = this.#subscriptions.get(id);
    if (subscription === undefined) {
      this.#send({ type: 'error', id, code: 'unknown_subscription', message: '订阅编号不存在' });
      return;
    }
    this.#forget(subscription);
    if (subscription.sent) {
      this.#sendUpstream({ type: 'unsubscribe', id: subscription.upstreamId });
    }
    this.#send({ type: 'unsubscribed', id, reason: 'client', last_seq: subscription.delivered });
  }

  #forget(subscription: Subscription): void {
    this.#clearRepair(subscription);
    clearTimeout(subscription.waitTimer);
    for (const entry of subscription.waiting) this.#waitingBytes -= entry.bytes;
    subscription.waiting = [];
    this.#subscriptions.delete(subscription.message.id);
    this.#upstreamSubscriptions.delete(subscription.upstreamId);
  }

  async #openUpstream(): Promise<void> {
    this.#opening = true;
    try {
      const response = await fetch(new URL('/v1/tickets', this.#options.realtimeUrl), {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#options.apiKey}` },
        signal: AbortSignal.any([this.#aborted.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
        redirect: 'error',
      });
      if (response.status !== 201) {
        await response.body?.cancel();
        throw new Error('Gateway did not issue a ticket');
      }
      const { ticket } = (await response.json()) as { ticket?: unknown };
      if (this.#aborted.signal.aborted) return;
      if (typeof ticket !== 'string' || ticket.length === 0)
        throw new Error('Invalid upstream ticket');
      const url = new URL('/v1/ws', this.#options.realtimeUrl);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('ticket', ticket);
      const upstream = new WebSocket(url, {
        handshakeTimeout: UPSTREAM_TIMEOUT_MS,
        maxPayload: MAX_UPSTREAM_FRAME_BYTES,
        perMessageDeflate: false,
      });
      this.#upstream = upstream;
      upstream.on('message', (data, binary) =>
        this.#handleUpstream((data as Buffer).toString('utf8'), binary),
      );
      upstream.on('open', () => {
        for (const subscription of this.#subscriptions.values()) this.#activate(subscription);
        this.#checkBackpressure();
      });
      upstream.on('error', () => this.close(1011, 'realtime gateway unavailable'));
      upstream.on('close', (code) => {
        this.close(code === 4008 ? code : 1012, 'realtime gateway disconnected');
      });
    } catch {
      this.close(1011, 'realtime gateway unavailable');
    }
  }

  #activate(subscription: Subscription): void {
    const { upstreamTopic, upstreamId, message, sent } = subscription;
    if (sent || upstreamTopic === null) return;
    subscription.sent = true;
    this.#upstreamSubscriptions.set(upstreamId, subscription);
    this.#sendUpstream({
      type: 'subscribe',
      id: upstreamId,
      topic: upstreamTopic,
      last_seq: message.lastSeq,
    });
  }

  #handleUpstream(text: string, binary: boolean): void {
    if (this.#aborted.signal.aborted || this.#expired()) return;
    let frame: ServerMessage;
    try {
      if (binary) throw new Error('Unexpected binary data');
      frame = JSON.parse(text) as ServerMessage;
      if (typeof frame !== 'object' || frame === null) throw new Error('Unexpected frame');
    } catch {
      this.close(1011, 'invalid realtime gateway frame');
      return;
    }

    if (!('id' in frame) || frame.id === undefined) return;
    const subscription = this.#upstreamSubscriptions.get(frame.id);
    if (subscription === undefined) return;
    if (frame.id !== subscription.upstreamId) {
      if (
        frame.type === 'subscribed' ||
        frame.type === 'error' ||
        frame.type === 'unsubscribed' ||
        frame.type === 'resync_required'
      ) {
        this.#finishRepairAttempt(subscription, frame.type === 'subscribed');
      }
      return;
    }
    const { id } = subscription.message;
    switch (frame.type) {
      case 'error':
        this.#forget(subscription);
        if (subscription.confirmed) {
          this.#send({
            type: 'unsubscribed',
            id,
            reason: 'upstream_unavailable',
            last_seq: subscription.delivered,
          });
        } else {
          this.#send({ ...frame, id });
        }
        break;
      case 'subscribed':
        subscription.upstreamConfirmed = true;
        this.#confirm(subscription);
        this.#scheduleRepair(subscription);
        break;
      case 'presence':
        this.#send({ ...frame, id });
        break;
      case 'event':
        if (subscription.message.topic.kind === 'session') {
          this.#queueSessionEvent(subscription, { ...frame, id }, Buffer.byteLength(text));
        } else {
          subscription.delivered = frame.seq;
          this.#send({ ...frame, id });
        }
        break;
      case 'unsubscribed':
      case 'resync_required':
        this.#forget(subscription);
        this.#send({ ...frame, id, last_seq: subscription.delivered });
        break;
    }
  }

  #scheduleRepair(subscription: Subscription): void {
    const repair = subscription.repair;
    const topic = subscription.upstreamTopic;
    if (
      repair === undefined ||
      topic === null ||
      !subscription.upstreamConfirmed ||
      repair.timer !== undefined ||
      repair.upstreamId !== undefined
    )
      return;
    if (repair.attempts >= SESSION_REPAIR_ATTEMPTS) {
      this.#forget(subscription);
      this.#sendUpstream({ type: 'unsubscribe', id: subscription.upstreamId });
      this.#send({
        type: 'resync_required',
        id: subscription.message.id,
        last_seq: subscription.delivered,
      });
      return;
    }
    repair.timer = setTimeout(
      () => {
        const id = `sub-${++this.#nextUpstreamId}`;
        repair.attempts += 1;
        repair.upstreamId = id;
        this.#upstreamSubscriptions.set(id, subscription);
        repair.timer = setTimeout(
          () => this.#finishRepairAttempt(subscription, true),
          UPSTREAM_TIMEOUT_MS,
        ).unref();
        // 暂时多开一个同主题订阅，网关会回查并刷新会话历史，同时继续推动原订阅。
        // 两个订阅共用同一条上游连接，在线人数不变，浏览器只接收原订阅的帧。
        this.#sendUpstream({ type: 'subscribe', id, topic, last_seq: subscription.delivered });
      },
      SESSION_NOTIFICATION_GRACE_MS * 2 ** repair.attempts,
    ).unref();
  }

  #finishRepairAttempt(subscription: Subscription, unsubscribe: boolean): void {
    const repair = subscription.repair;
    if (repair === undefined) return;
    this.#detachRepair(repair, unsubscribe);
    if (!this.#aborted.signal.aborted) this.#scheduleRepair(subscription);
  }

  #clearRepair(subscription: Subscription): void {
    const repair = subscription.repair;
    if (repair === undefined) return;
    subscription.repair = undefined;
    this.#detachRepair(repair, true);
  }

  #detachRepair(repair: SessionRepair, unsubscribe: boolean): void {
    clearTimeout(repair.timer);
    repair.timer = undefined;
    const id = repair.upstreamId;
    repair.upstreamId = undefined;
    if (id !== undefined) {
      this.#upstreamSubscriptions.delete(id);
      if (unsubscribe && !this.#aborted.signal.aborted) {
        this.#sendUpstream({ type: 'unsubscribe', id });
      }
    }
  }

  #queueSessionEvent(subscription: Subscription, frame: EventMessage, bytes: number): void {
    if (this.#waitingBytes + bytes > MAX_UPSTREAM_FRAME_BYTES) {
      this.close(4008, 'too many waiting events');
      return;
    }
    subscription.waiting.push({ frame, bytes });
    this.#waitingBytes += bytes;
    this.#flushSessionEvents(subscription);
  }

  #flushSessionEvents(subscription: Subscription): void {
    while (subscription.waiting.length > 0 && !this.#aborted.signal.aborted) {
      const entry = subscription.waiting[0]!;
      // 上游先发通知，BFF 随后才收到创建响应并保存归属。先等提交，再允许客户端订阅运行。
      const runId = entry.frame.data?.run_id;
      let run: { question?: string } | null = null;
      try {
        if (entry.frame.event === 'run.created' && typeof runId === 'string') {
          run = this.#options.resolveSessionRun(this.context, subscription.message.topic.id, runId);
        }
      } catch {
        // 存储暂时不可读，沿用等待提交的处理方式。
      }
      if (!run) {
        subscription.waitTimer ??= setTimeout(() => {
          const { id } = subscription.message;
          this.#forget(subscription);
          this.#sendUpstream({ type: 'unsubscribe', id: subscription.upstreamId });
          this.#send({
            type: 'unsubscribed',
            id,
            reason: 'upstream_unavailable',
            last_seq: subscription.delivered,
          });
        }, UPSTREAM_TIMEOUT_MS).unref();
        return;
      }
      clearTimeout(subscription.waitTimer);
      subscription.waitTimer = undefined;
      subscription.waiting.shift();
      this.#waitingBytes -= entry.bytes;
      subscription.delivered = entry.frame.seq;
      subscription.lastDeliveredRunId = String(runId);
      if (subscription.repair?.runId === runId) this.#clearRepair(subscription);
      const { question } = run;
      this.#send(
        question === undefined
          ? entry.frame
          : { ...entry.frame, data: { ...entry.frame.data, input: question } },
      );
    }
  }

  #sendUpstream(message: Record<string, unknown>): void {
    const upstream = this.#upstream;
    if (upstream?.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(message);
    if (
      upstream.bufferedAmount + Buffer.byteLength(text) >
      this.#maxBufferedBytes + MAX_CLIENT_FRAME_BYTES
    ) {
      this.close(4008, 'upstream send buffer full');
      return;
    }
    upstream.send(text);
  }

  #send(message: ServerMessage): void {
    if (this.#browser.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(message);
    if (
      this.#browser.bufferedAmount + Buffer.byteLength(text) >
      this.#maxBufferedBytes + MAX_UPSTREAM_FRAME_BYTES
    ) {
      this.close(4008, 'client send buffer full');
      return;
    }
    this.#browser.send(text, () => this.#checkBackpressure());
    this.#checkBackpressure();
  }

  #checkBackpressure(): void {
    if (this.#aborted.signal.aborted) return;
    if (this.#browser.bufferedAmount > this.#maxBufferedBytes) {
      this.#browser.pause();
      if (this.#upstream?.readyState === WebSocket.OPEN) this.#upstream.pause();
      this.#slowTimer ??= setTimeout(
        () => this.close(4008, 'slow consumer'),
        this.#options.slowClientTimeoutMs ?? UPSTREAM_TIMEOUT_MS,
      ).unref();
      return;
    }
    clearTimeout(this.#slowTimer);
    this.#slowTimer = undefined;
    if (this.#browser.isPaused) this.#browser.resume();
    if (this.#upstream?.isPaused) this.#upstream.resume();
  }
}
