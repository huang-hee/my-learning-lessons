/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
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
  maxMessagesPerSecond: number;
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
  /** 心跳：上次发 ping 之后有没有收到 pong 或别的消息 */
  alive = true;
  readonly #deps: ConnectionDeps;
  #closeTimer: NodeJS.Timeout | null = null;

  constructor(ws: WebSocket, apiKey: string, deps: ConnectionDeps) {
    this.ws = ws;
    this.apiKey = apiKey;
    this.#deps = deps;
    // 文本帧在 ws 里是 Buffer（binaryType 默认是 nodebuffer）
    ws.on('message', (data, isBinary) => {
      // 收到消息就说明对端还在：它的 pong 可能排在一大批还没读完的消息后面
      this.alive = true;
      this.#onMessage((data as Buffer).toString('utf8'), isBinary);
    });
    ws.on('pong', () => {
      this.alive = true;
    });
    ws.on('close', () => this.#onClose());
    // 写到已经断开的连接会报错；断开由 close 事件处理，这里只接住，不让它变成未捕获的异常
    ws.on('error', () => {});
  }

  // region 收消息
  /**
   * 第 6 步：处理每条消息之前先用掉一个额度（rate-limit.ts 的 createRateLimit，每秒 maxMessagesPerSecond 条），
   * 用完以 4029 关闭；协议层的 ping 帧（ws 的 'ping' 事件）也计入。已经在关闭的连接，收到的消息不再处理
   */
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
  /** 第 6 步：发完之后看 bufferedAmount，超过上限就停止读取这条连接并开始计时，见下面的「慢客户端」 */
  send(message: ServerMessage): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  forget(subscription: Subscription): void {
    if (this.subscriptions.get(subscription.id) === subscription) {
      this.subscriptions.delete(subscription.id);
    }
  }
  // endregion 发消息

  // region 慢客户端
  /**
   * 第 6 步：ws.bufferedAmount 超过 maxBufferedBytes 时返回 false，记下这个订阅，
   * 等积压都写进操作系统的缓冲区之后调用它的 pump()。
   * 超过上限的那一刻起用 ws.pause() 停止读取（只发不读的客户端，每条消息都会带来一条回复），写出去之后 ws.resume()；
   * slowClientTimeoutMs 还没写出去，以 4008 关闭。
   * 起始代码总是可写。
   */
  writable(subscription: Subscription): boolean {
    return true;
  }

  /** 第 6 步：补发的代码用，可写时立即兑现，否则等积压写出去（或连接关闭）。起始代码总是立即兑现 */
  whenWritable(): Promise<void> {
    return Promise.resolve();
  }

  resynced(): void {
    this.#deps.onResync();
  }
  // endregion 慢客户端

  // region 关闭
  /**
   * 发关闭帧，CLOSE_TIMEOUT_MS 内没完成关闭握手就直接断开。
   * 关闭帧排在积压的数据后面，一直不读的客户端永远回不了它；terminate 不等对方，直接销毁套接字。
   * 第 6 步：停止读取的连接还要先恢复，否则收不到对方回的关闭帧
   */
  close(code: number, reason: string): void {
    this.ws.close(code, reason);
    this.#closeTimer ??= setTimeout(() => this.ws.terminate(), this.#deps.closeTimeoutMs);
  }
  // endregion 关闭

  // region 清理
  /** 连接断开后，这条连接上的订阅全部 drop()，主题那一侧才会释放上游、更新在线人数 */
  #onClose(): void {
    if (this.#closeTimer !== null) clearTimeout(this.#closeTimer);
    for (const subscription of [...this.subscriptions.values()]) subscription.drop();
  }
  // endregion 清理
}
