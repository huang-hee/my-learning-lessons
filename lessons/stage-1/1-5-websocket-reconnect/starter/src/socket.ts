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

/**
 * 会自动重连的 WebSocket 客户端。
 * 起始版本：只连一次，断了就停在 closed；断线期间的消息直接丢掉；没有心跳。按课文「动手写」补全。
 */
export class ReconnectingSocket {
  readonly #onMessage: (data: unknown) => void;
  readonly #onStateChange: (state: SocketState) => void;
  #state: SocketState = 'connecting';
  #socket: SocketLike;

  // region starter-constructor
  constructor(url: string, options: ReconnectOptions = {}) {
    const createSocket = options.createSocket ?? ((target) => new WebSocket(target));
    this.#onMessage = options.onMessage ?? (() => {});
    this.#onStateChange = options.onStateChange ?? (() => {});
    this.#socket = createSocket(url);
    this.#socket.onopen = () => this.#setState('open');
    this.#socket.onmessage = (event) => this.#onMessage(event.data);
    this.#socket.onclose = () => this.#setState('closed');
  }
  // endregion starter-constructor

  get state(): SocketState {
    return this.#state;
  }

  #setState(state: SocketState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#onStateChange(state);
  }

  /** 连着就直接发，返回 true；没连着时丢掉，返回 false */
  send(data: string): boolean {
    if (this.#state !== 'open') return false;
    this.#socket.send(data);
    return true;
  }

  close(): void {
    this.#socket.close();
    this.#setState('closed');
  }
}
