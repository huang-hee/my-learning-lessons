import type { ServerMessage } from '../../../realtime-gateway/node/src/protocol.ts';
import { ApiError, type WorkbenchApi } from './api.ts';
import { contiguousEvents, isTerminalEvent, type RunEvent } from './timeline.ts';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
type Topic = `run:${string}` | `session:${string}`;

export interface ConnectionOptions {
  onRunEvents(runId: string, events: readonly RunEvent[]): void;
  onRunCreated?(sessionId: string, runId: string): void;
  onStatus?(status: ConnectionStatus, detail?: string): void;
  /** 单个主题读取或订阅失败，其余主题照常。retrying 为真时会自动重试。 */
  onTopicError?(topic: Topic, message: string, retrying: boolean): void;
  /** 主题的历史已经补齐，开始订阅。 */
  onTopicReady?(topic: Topic): void;
  /** 凭据失效后不再重连，由界面提示更换凭据。 */
  onUnauthorized?(error: ApiError): void;
  makeSocket?: (url: string) => WebSocket;
  origin?: string;
  retryDelayMs?: number;
}

interface WatchedRun {
  id: string;
  /** 已经收到的最后序号，从它之后继续读取。 */
  lastSeq?: number;
}

interface WatchedTopic {
  topic: Topic;
  resourceId: string;
  cursor: number;
  subscriptionId?: string;
  loading?: AbortController;
  ready: boolean;
  finished: boolean;
}

const HISTORY_PAGE_SIZE = 200;
const SOCKET_OPEN = 1;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const closeReasons: Record<number, string> = {
  4008: '连接积压，正在补读记录',
  4401: '访问凭据已到期，正在重新确认',
};

function parseMessage(data: unknown): ServerMessage | undefined {
  if (typeof data !== 'string') return;
  try {
    const value: unknown = JSON.parse(data);
    if (value !== null && typeof value === 'object' && 'type' in value) {
      return value as ServerMessage;
    }
  } catch {
    return;
  }
}

function socketUrl(origin: string, ticket: string): string {
  const url = new URL('/v1/ws', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('ticket', ticket);
  return url.toString();
}

/** 等待一段时间，中止时提前结束。 */
function pause(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, delayMs);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}

export class WorkbenchConnection {
  readonly #api: WorkbenchApi;
  readonly #options: ConnectionOptions;
  readonly #topics = new Map<Topic, WatchedTopic>();
  readonly #subscriptions = new Map<string, WatchedTopic>();
  #ticketRequest?: AbortController;
  #socket?: WebSocket;
  #retryTimer?: ReturnType<typeof setTimeout>;
  #handshakeTimer?: ReturnType<typeof setTimeout>;
  #openedAt?: number;
  #subscriptionNumber = 0;
  #failures = 0;
  #closed = false;
  #blocked = false;

  constructor(api: WorkbenchApi, options: ConnectionOptions) {
    this.#api = api;
    this.#options = options;
  }

  watch(sessionId: string | null, runs: readonly WatchedRun[]): void {
    if (this.#closed) return;

    const desired = new Map<Topic, WatchedRun>();
    if (sessionId !== null) desired.set(`session:${sessionId}`, { id: sessionId });
    for (const run of runs) desired.set(`run:${run.id}`, run);
    for (const [key, topic] of this.#topics) {
      if (desired.has(key)) continue;
      this.#topics.delete(key);
      topic.loading?.abort();
      this.#detach(topic, true);
    }
    for (const [topic, run] of desired) {
      if (this.#topics.has(topic)) continue;
      this.#topics.set(topic, {
        topic,
        resourceId: run.id,
        cursor: run.lastSeq ?? 0,
        ready: topic.startsWith('session:'),
        finished: false,
      });
    }
    if (this.#topics.size === 0) {
      this.#stopConnection();
      return;
    }
    if (!this.#blocked && this.#retryTimer === undefined) {
      this.#sync();
      this.#ensureConnection();
    }
  }

  reconnect(): void {
    if (this.#closed || this.#topics.size === 0) return;
    this.#blocked = false;
    this.#failures = 0;
    this.#stopConnection();
    this.#ensureConnection(true);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#stopConnection();
    this.#topics.clear();
  }

  #stopConnection(): void {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#handshakeTimer);
    this.#retryTimer = undefined;
    this.#handshakeTimer = undefined;
    this.#ticketRequest?.abort();
    this.#ticketRequest = undefined;
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
    this.#subscriptions.clear();
    for (const topic of this.#topics.values()) {
      topic.subscriptionId = undefined;
      topic.loading?.abort();
      topic.loading = undefined;
      topic.ready = topic.topic.startsWith('session:');
    }
  }

  #ensureConnection(reconnecting = false): void {
    if (
      this.#closed ||
      this.#blocked ||
      this.#topics.size === 0 ||
      this.#ticketRequest !== undefined ||
      this.#socket !== undefined ||
      this.#retryTimer !== undefined
    )
      return;
    const attempt = new AbortController();
    this.#ticketRequest = attempt;
    this.#handshakeTimer = setTimeout(() => this.#retry('实时连接建立超时'), HANDSHAKE_TIMEOUT_MS);
    if (this.#failures === 0)
      this.#options.onStatus?.(reconnecting ? 'reconnecting' : 'connecting');
    if (!attempt.signal.aborted) void this.#open(attempt);
  }

  async #open(attempt: AbortController): Promise<void> {
    try {
      const { ticket } = await this.#api.createTicket(attempt.signal);
      if (attempt.signal.aborted) return;
      const url = socketUrl(this.#options.origin ?? location.origin, ticket);
      const socket = this.#options.makeSocket?.(url) ?? new WebSocket(url);
      this.#ticketRequest = undefined;
      this.#socket = socket;

      socket.addEventListener('open', () => {
        if (this.#socket !== socket) return;
        clearTimeout(this.#handshakeTimer);
        this.#handshakeTimer = undefined;
        this.#openedAt = Date.now();
        this.#options.onStatus?.('connected');
        this.#sync();
      });
      socket.addEventListener('message', (event) => {
        if (this.#socket === socket) this.#onMessage(parseMessage(event.data));
      });
      socket.addEventListener('close', (event) => {
        if (this.#socket !== socket) return;
        this.#retry(closeReasons[event.code] ?? '实时连接已断开');
      });
    } catch (error) {
      if (!attempt.signal.aborted) this.#recover(error);
    }
  }

  #recover(error: unknown): void {
    const message = error instanceof Error ? error.message : '连接工作台失败';
    if (error instanceof ApiError && !error.retryable) {
      this.#blocked = true;
      this.#stopConnection();
      this.#options.onStatus?.('disconnected', message);
      if (error.status === 401) this.#options.onUnauthorized?.(error);
      return;
    }
    const delay = error instanceof ApiError ? error.retryAfterSeconds : undefined;
    this.#retry(message, delay);
  }

  #retry(detail: string, retryAfterSeconds = 0): void {
    if (this.#closed || this.#blocked || this.#topics.size === 0) return;
    if (this.#openedAt !== undefined && Date.now() - this.#openedAt > HANDSHAKE_TIMEOUT_MS) {
      this.#failures = 0;
    }
    this.#openedAt = undefined;
    this.#stopConnection();
    const delay = this.#backoff(this.#failures++, retryAfterSeconds);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#ensureConnection();
    }, delay);
    this.#options.onStatus?.('reconnecting', detail);
  }

  #backoff(failures: number, retryAfterSeconds = 0): number {
    const base = this.#options.retryDelayMs ?? 500;
    const delay = Math.min(base * 2 ** Math.min(failures, 5), 10_000);
    return Math.min(Math.max(delay, retryAfterSeconds * 1000), 2_147_483_647);
  }

  #sync(): void {
    for (const topic of this.#topics.values()) this.#startTopic(topic);
  }

  #startTopic(topic: WatchedTopic): void {
    if (topic.finished || topic.subscriptionId !== undefined || topic.loading !== undefined) return;
    if (topic.ready) {
      this.#subscribe(topic);
      return;
    }
    const controller = new AbortController();
    topic.loading = controller;
    void this.#loadHistory(topic, controller);
  }

  async #loadHistory(topic: WatchedTopic, controller: AbortController): Promise<void> {
    const { signal } = controller;
    for (let failures = 0; !signal.aborted; failures++) {
      try {
        await this.#readHistory(topic, signal);
        break;
      } catch (error) {
        if (signal.aborted) return;
        const known = error instanceof ApiError ? error : undefined;
        // 凭据失效影响所有主题，其余错误只重试或放弃这一个主题。
        if (known?.status === 401) {
          this.#recover(error);
          return;
        }
        const retrying = known?.retryable ?? true;
        const message = error instanceof Error ? error.message : '读取运行记录失败';
        this.#options.onTopicError?.(topic.topic, message, retrying);
        if (!retrying) {
          topic.finished = true;
          topic.loading = undefined;
          return;
        }
        await pause(this.#backoff(failures, known?.retryAfterSeconds), signal);
      }
    }
    if (signal.aborted) return;
    topic.loading = undefined;
    if (!topic.finished) {
      topic.ready = true;
      this.#subscribe(topic);
    }
    this.#options.onTopicReady?.(topic.topic);
  }

  async #readHistory(topic: WatchedTopic, signal: AbortSignal): Promise<void> {
    let fullPage: boolean;
    do {
      const page = await this.#api.listEvents(topic.resourceId, topic.cursor, signal);
      if (signal.aborted) return;
      const next = contiguousEvents(topic.resourceId, topic.cursor, page);
      if (next.length > 0) this.#deliver(topic, next);
      if (signal.aborted || topic.finished) return;
      if (page.some((event) => event.seq > topic.cursor)) {
        throw new Error('运行记录缺少连续事件，正在重试');
      }
      fullPage = page.length === HISTORY_PAGE_SIZE && next.length > 0;
    } while (fullPage);
  }

  #subscribe(topic: WatchedTopic): void {
    if (this.#socket?.readyState !== SOCKET_OPEN) return;
    const id = `subscription-${++this.#subscriptionNumber}`;
    topic.subscriptionId = id;
    this.#subscriptions.set(id, topic);
    this.#socket.send(
      JSON.stringify({ type: 'subscribe', id, topic: topic.topic, last_seq: topic.cursor }),
    );
  }

  #detach(topic: WatchedTopic, notify: boolean): void {
    const { subscriptionId: id } = topic;
    if (id === undefined) return;
    topic.subscriptionId = undefined;
    this.#subscriptions.delete(id);
    if (notify && this.#socket?.readyState === SOCKET_OPEN) {
      this.#socket.send(JSON.stringify({ type: 'unsubscribe', id }));
    }
  }

  #onMessage(message: ServerMessage | undefined): void {
    if (!message || !('id' in message) || typeof message.id !== 'string') return;
    const topic = this.#subscriptions.get(message.id);
    if (topic === undefined) return;

    switch (message.type) {
      case 'event':
        this.#onEvent(topic, message);
        break;
      case 'resync_required':
        this.#repairTopic(topic, false);
        break;
      case 'unsubscribed':
        this.#detach(topic, false);
        if (message.reason === 'upstream_unavailable') {
          this.#retry('订阅暂不可用，正在重连');
        } else if (message.reason === 'ended' && message.last_seq > topic.cursor) {
          this.#repairTopic(topic, false);
        } else {
          topic.finished = true;
        }
        break;
      case 'error':
        this.#detach(topic, false);
        if (message.code === 'upstream_unavailable') {
          this.#retry('订阅暂不可用，正在重连');
        } else {
          topic.finished = true;
          this.#options.onTopicError?.(topic.topic, message.message, false);
        }
        break;
    }
  }

  #repairTopic(topic: WatchedTopic, notify: boolean): void {
    this.#detach(topic, notify);
    topic.ready = topic.topic.startsWith('session:');
    this.#startTopic(topic);
  }

  #onEvent(topic: WatchedTopic, event: Extract<ServerMessage, { type: 'event' }>): void {
    if (!Number.isSafeInteger(event.seq) || event.seq <= topic.cursor) return;
    if (event.seq !== topic.cursor + 1) {
      this.#repairTopic(topic, true);
      return;
    }
    if (topic.topic.startsWith('session:')) {
      const runId = event.data?.run_id;
      if (event.event !== 'run.created' || typeof runId !== 'string') return;
      topic.cursor = event.seq;
      this.#options.onRunCreated?.(topic.resourceId, runId);
      return;
    }
    if (typeof event.event !== 'string' || typeof event.at !== 'string') return;
    this.#deliver(topic, [
      {
        runId: topic.resourceId,
        seq: event.seq,
        eventType: event.event,
        occurredAt: event.at,
        data: event.data,
      },
    ]);
  }

  #deliver(topic: WatchedTopic, events: readonly RunEvent[]): void {
    const last = events.at(-1)!;
    topic.cursor = last.seq;
    if (isTerminalEvent(last)) {
      topic.finished = true;
      this.#detach(topic, true);
    }
    this.#options.onRunEvents(topic.resourceId, events);
  }
}
