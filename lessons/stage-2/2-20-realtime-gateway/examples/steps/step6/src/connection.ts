// 一条 WebSocket 连接：解析客户端消息、管理这条连接上的订阅、处理慢客户端。规格第 4、7 节。
import type { WebSocket } from 'ws';
import { parseClientMessage, type ClientMessage, type ServerMessage } from './protocol.ts';
import type { RunFeeds } from './run-feed.ts';
import type { SessionHubs } from './session-hub.ts';
import { Subscription, type SubscriptionOwner } from './subscription.ts';

// region 依赖
export interface ConnectionDeps {
  feeds: RunFeeds;
  hubs: SessionHubs;
  maxSubscriptions: number;
  maxBufferedBytes: number;
  slowClientTimeoutMs: number;
  closeTimeoutMs: number;
  /** 发出 resync_required、因为慢客户端关闭连接时计数（指标） */
  onResync: () => void;
  onSlowClose: () => void;
}

type SubscribeMessage = Extract<ClientMessage, { type: 'subscribe' }>;
// endregion 依赖

export class Connection implements SubscriptionOwner {
  readonly ws: WebSocket;
  readonly apiKey: string;
  readonly subscriptions = new Map<string, Subscription>();
  /** 心跳：上次发 ping 之后有没有收到 pong */
  alive = true;
  readonly #deps: ConnectionDeps;
  #slowTimer: NodeJS.Timeout | null = null;
  #closeTimer: NodeJS.Timeout | null = null;
  /** 交给 ws 的消息条数、其中已经写进操作系统的条数：两者相等说明积压都写出去了 */
  #sent = 0;
  #flushed = 0;
  /** 等积压写出去的订阅，和等着可写的补发 */
  readonly #waiting = new Set<Subscription>();
  #wakers: (() => void)[] = [];

  constructor(ws: WebSocket, apiKey: string, deps: ConnectionDeps) {
    this.ws = ws;
    this.apiKey = apiKey;
    this.#deps = deps;
    // 文本帧在 ws 里是 Buffer（binaryType 默认是 nodebuffer）
    ws.on('message', (data, isBinary) =>
      this.#onMessage((data as Buffer).toString('utf8'), isBinary),
    );
    ws.on('pong', () => {
      this.alive = true;
    });
    ws.on('close', () => this.#onClose());
    // 写到已经断开的连接会报错；断开由 close 事件处理，这里只接住，不让它变成未捕获的异常
    ws.on('error', () => {});
  }

  // region 收消息
  #onMessage(text: string, isBinary: boolean): void {
    if (isBinary) {
      this.send({ type: 'error', code: 'invalid_message', message: '只接受文本帧' });
      return;
    }
    const parsed = parseClientMessage(text);
    if (!parsed.ok) {
      const { id, code, message } = parsed;
      this.send(
        id === undefined ? { type: 'error', code, message } : { type: 'error', id, code, message },
      );
      return;
    }
    const message = parsed.message;
    if (message.type === 'ping') this.send({ type: 'pong' });
    else if (message.type === 'subscribe') this.#subscribe(message);
    else this.#unsubscribe(message.id);
  }
  // endregion 收消息

  // region 订阅
  /** 检查编号和数量，建一个订阅交给对应的主题；主题回 subscribed 或 error */
  #subscribe(message: SubscribeMessage): void {
    const { id } = message;
    if (this.subscriptions.has(id)) {
      this.send({
        type: 'error',
        id,
        code: 'duplicate_subscription',
        message: '这条连接上已经有这个编号的订阅',
      });
      return;
    }
    if (this.subscriptions.size >= this.#deps.maxSubscriptions) {
      const text = `每条连接最多 ${this.#deps.maxSubscriptions} 个订阅`;
      this.send({ type: 'error', id, code: 'too_many_subscriptions', message: text });
      return;
    }
    const subscription = new Subscription(
      this,
      id,
      message.topicText,
      this.apiKey,
      message.lastSeq,
    );
    // 先登记再交给主题：主题可能同步地就让它结束，forget 要找得到它
    this.subscriptions.set(id, subscription);
    if (message.topic.kind === 'run') this.#deps.feeds.attach(subscription, message.topic.id);
    else this.#deps.hubs.attach(subscription, message.topic.id);
  }

  #unsubscribe(id: string): void {
    const subscription = this.subscriptions.get(id);
    if (subscription === undefined) {
      this.send({ type: 'error', id, code: 'unknown_subscription', message: '没有这个编号的订阅' });
      return;
    }
    subscription.end('client');
  }
  // endregion 订阅

  // region 发消息
  send(message: ServerMessage): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    this.#sent += 1;
    // 回调在这条消息写进操作系统的套接字缓冲区之后调用（出错时也调用）
    this.ws.send(JSON.stringify(message), () => {
      this.#flushed += 1;
      if (this.#flushed === this.#sent) this.#drained();
    });
  }

  forget(subscription: Subscription): void {
    if (this.subscriptions.get(subscription.id) === subscription) {
      this.subscriptions.delete(subscription.id);
    }
  }
  // endregion 发消息

  // region 慢客户端
  /**
   * bufferedAmount 是交给了 ws、还没写进操作系统缓冲区的字节数，超过上限说明客户端读不动了。
   * 这时不再发事件（事件留在任务的缓存里），积压都写出去之后再叫醒等着的订阅
   */
  writable(subscription: Subscription): boolean {
    if (this.ws.bufferedAmount <= this.#deps.maxBufferedBytes) return true;
    this.#waiting.add(subscription);
    this.#startSlowTimer();
    return false;
  }

  /** 补发的代码用：可写时立即兑现，否则等积压写出去（或连接关闭） */
  whenWritable(): Promise<void> {
    if (this.ws.bufferedAmount <= this.#deps.maxBufferedBytes) return Promise.resolve();
    this.#startSlowTimer();
    return new Promise((resolve) => this.#wakers.push(resolve));
  }

  resynced(): void {
    this.#deps.onResync();
  }

  /** 从开始等算起，SLOW_CLIENT_TIMEOUT_MS 内积压一直没写出去，就以 4008 关闭 */
  #startSlowTimer(): void {
    this.#slowTimer ??= setTimeout(() => {
      this.#deps.onSlowClose();
      this.close(4008, 'slow consumer');
    }, this.#deps.slowClientTimeoutMs);
  }

  #drained(): void {
    if (this.#slowTimer !== null) clearTimeout(this.#slowTimer);
    this.#slowTimer = null;
    const waiting = [...this.#waiting];
    const wakers = this.#wakers;
    this.#waiting.clear();
    this.#wakers = [];
    for (const wake of wakers) wake();
    for (const subscription of waiting) subscription.pump();
  }
  // endregion 慢客户端

  // region 关闭
  /**
   * 发关闭帧，CLOSE_TIMEOUT_MS 内没完成关闭握手就直接断开。
   * 关闭帧排在积压的数据后面，一直不读的客户端永远回不了它；terminate 不等对方，直接销毁套接字
   */
  close(code: number, reason: string): void {
    this.ws.close(code, reason);
    this.#closeTimer ??= setTimeout(() => this.ws.terminate(), this.#deps.closeTimeoutMs);
  }
  // endregion 关闭

  // region 清理
  #onClose(): void {
    if (this.#slowTimer !== null) clearTimeout(this.#slowTimer);
    if (this.#closeTimer !== null) clearTimeout(this.#closeTimer);
    for (const subscription of [...this.subscriptions.values()]) subscription.drop();
    // 等着可写的补发也叫醒：它们会发现订阅已经结束，自己退出
    for (const wake of this.#wakers) wake();
    this.#wakers = [];
    this.#waiting.clear();
  }
  // endregion 清理
}
