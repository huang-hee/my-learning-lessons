// region types
/** connecting：第一次连接；reconnecting：断线后等待或正在重连；closed：调用了 close() */
export type SocketState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** 用到的 WebSocket 子集：浏览器和 Node 的全局 WebSocket 都满足 */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
}

/** 定时器和当前时间。判题传入假时钟，不用等真实时间 */
export interface Clock {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** 当前时间（毫秒） */
  now(): number;
}
// endregion types

// region options
export interface ReconnectOptions {
  /** 创建连接，默认用全局的 WebSocket */
  createSocket?: (url: string) => SocketLike;
  clock?: Clock;
  /** 返回 [0, 1) 的随机数，默认 Math.random */
  random?: () => number;
  /** 第一次重连的退避上限，之后每次翻倍 */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** 连接打开期间，每隔多久发一次心跳消息 */
  heartbeatIntervalMs?: number;
  /** 超过多久收不到任何消息，就认为连接已经断了 */
  heartbeatTimeoutMs?: number;
  heartbeatMessage?: string;
  /** 断线期间最多排队多少条消息 */
  maxQueue?: number;
  onMessage?: (data: unknown) => void;
  onStateChange?: (state: SocketState) => void;
}
// endregion options

// region defaults
const realClock: Clock = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

/** WebSocket.OPEN，写成常量是因为注入的连接不一定有这个静态属性 */
const OPEN = 1;
// endregion defaults

/** 会自动重连的 WebSocket 客户端。 */
export class ReconnectingSocket {
  // region fields
  readonly #url: string;
  readonly #createSocket: (url: string) => SocketLike;
  readonly #clock: Clock;
  readonly #random: () => number;
  readonly #options: Required<
    Pick<
      ReconnectOptions,
      | 'baseDelayMs'
      | 'maxDelayMs'
      | 'heartbeatIntervalMs'
      | 'heartbeatTimeoutMs'
      | 'heartbeatMessage'
      | 'maxQueue'
    >
  >;
  readonly #onMessage: (data: unknown) => void;
  readonly #onStateChange: (state: SocketState) => void;

  #state: SocketState = 'connecting';
  #socket: SocketLike | null = null;
  /** 连续失败了几次，决定下一次退避多久；连上后归零 */
  #attempt = 0;
  #reconnectTimer: unknown = null;
  #heartbeatTimer: unknown = null;
  #deadTimer: unknown = null;
  #queue: string[] = [];
  // endregion fields

  // region constructor
  constructor(url: string, options: ReconnectOptions = {}) {
    this.#url = url;
    this.#createSocket = options.createSocket ?? ((target) => new WebSocket(target));
    this.#clock = options.clock ?? realClock;
    this.#random = options.random ?? Math.random;
    this.#options = {
      baseDelayMs: options.baseDelayMs ?? 500,
      maxDelayMs: options.maxDelayMs ?? 30_000,
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 15_000,
      heartbeatTimeoutMs: options.heartbeatTimeoutMs ?? 45_000,
      heartbeatMessage: options.heartbeatMessage ?? 'ping',
      maxQueue: options.maxQueue ?? 100,
    };
    this.#onMessage = options.onMessage ?? (() => {});
    this.#onStateChange = options.onStateChange ?? (() => {});
    this.#connect();
  }

  get state(): SocketState {
    return this.#state;
  }
  // endregion constructor

  // region connect
  #connect(): void {
    this.#reconnectTimer = null;
    const socket = this.#createSocket(this.#url);
    this.#socket = socket;
    // 握手也可能一直没有回音：同样按心跳超时判定
    this.#resetDeadTimer();
    socket.onopen = () => {
      this.#attempt = 0;
      this.#setState('open');
      this.#flushQueue();
      this.#startHeartbeat();
    };
    socket.onmessage = (event) => {
      this.#resetDeadTimer();
      this.#onMessage(event.data);
    };
    // 出错之后一定会跟着 close 事件，所以不监听 error，重连统一放在 close 里处理
    socket.onclose = () => this.#handleDisconnect();
  }

  #setState(state: SocketState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#onStateChange(state);
  }
  // endregion connect

  // region disconnect
  /** 连接断了（close 事件或心跳超时）：丢掉旧连接，按退避时间安排重连 */
  #handleDisconnect(): void {
    this.#dropSocket();
    this.#setState('reconnecting');
    const delay = this.#backoff(this.#attempt);
    this.#attempt += 1;
    this.#reconnectTimer = this.#clock.setTimeout(() => this.#connect(), delay);
  }

  /** 摘掉旧连接的回调再关闭它：它迟到的 close 事件不会再触发一次重连 */
  #dropSocket(): void {
    this.#stopHeartbeat();
    const socket = this.#socket;
    if (socket === null) return;
    this.#socket = null;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  /** 指数退避加随机抖动：在 0 到 min(上限, 基数 × 2^attempt) 之间随机取一个值 */
  #backoff(attempt: number): number {
    const ceiling = Math.min(this.#options.maxDelayMs, this.#options.baseDelayMs * 2 ** attempt);
    return this.#random() * ceiling;
  }
  // endregion disconnect

  // region heartbeat
  #startHeartbeat(): void {
    this.#resetDeadTimer();
    const beat = () => {
      this.#socket?.send(this.#options.heartbeatMessage);
      this.#heartbeatTimer = this.#clock.setTimeout(beat, this.#options.heartbeatIntervalMs);
    };
    this.#heartbeatTimer = this.#clock.setTimeout(beat, this.#options.heartbeatIntervalMs);
  }

  /** 收到任何消息都说明连接还活着，重新计时 */
  #resetDeadTimer(): void {
    if (this.#deadTimer !== null) this.#clock.clearTimeout(this.#deadTimer);
    // 半开的连接可能永远等不到 close 事件，超时就自己判定断线
    this.#deadTimer = this.#clock.setTimeout(
      () => this.#handleDisconnect(),
      this.#options.heartbeatTimeoutMs,
    );
  }

  #stopHeartbeat(): void {
    if (this.#heartbeatTimer !== null) this.#clock.clearTimeout(this.#heartbeatTimer);
    if (this.#deadTimer !== null) this.#clock.clearTimeout(this.#deadTimer);
    this.#heartbeatTimer = null;
    this.#deadTimer = null;
  }
  // endregion heartbeat

  // region send
  /** 连着就直接发；断线期间排队，连上后按顺序发出。返回 false 表示没有接收这条消息 */
  send(data: string): boolean {
    if (this.#state === 'closed') return false;
    if (this.#state === 'open' && this.#socket?.readyState === OPEN) {
      this.#socket.send(data);
      return true;
    }
    // 队列满了拒绝新消息，不挤掉已经排队的
    if (this.#queue.length >= this.#options.maxQueue) return false;
    this.#queue.push(data);
    return true;
  }

  #flushQueue(): void {
    const queued = this.#queue;
    this.#queue = [];
    for (const data of queued) this.#socket?.send(data);
  }
  // endregion send

  // region close
  /** 主动关闭：不再重连，清掉所有定时器和排队的消息 */
  close(): void {
    if (this.#state === 'closed') return;
    if (this.#reconnectTimer !== null) this.#clock.clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
    this.#queue = [];
    this.#dropSocket();
    this.#setState('closed');
  }
  // endregion close
}
