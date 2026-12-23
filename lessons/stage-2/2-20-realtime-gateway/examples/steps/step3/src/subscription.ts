// 一个订阅：连接上一个客户端编号对应的状态。任务主题（run-feed.ts）和会话主题（session-hub.ts）
// 只通过这里的方法给客户端发消息，订阅的消息顺序（规格 4.2）由这个类保证。
//
// 订阅不是被「推」事件，而是带着自己的序号去事件来源里「取」：pump() 从 delivered + 1 开始一个个取、一个个发，
// 连接积压超过上限就停下，等连接把数据写出去再接着取。快的订阅一直跟在最新事件后面，慢的订阅落在后面，
// 落后太多（要的事件已经被挤出缓存）就发 resync_required。规格第 7 节。
import type { ErrorCode, ServerMessage, TopicEvent, UnsubscribeReason } from './protocol.ts';

// region 接口
/** 事件来源：任务的缓存、会话的任务列表 */
export interface EventSource {
  /**
   * 序号为 seq 的事件。还没有时返回 'pending'；已经被挤出缓存时返回 'trimmed'；
   * 主题已经结束、不会再有这个序号时返回 'ended'
   */
  eventAt(seq: number): TopicEvent | 'pending' | 'trimmed' | 'ended';
}

/** 订阅需要连接提供的能力 */
export interface SubscriptionOwner {
  /** 发一条消息，不看积压：只用来回应客户端，和发每个订阅最多一条的 subscribed、结束消息 */
  send(message: ServerMessage): void;
  /** 积压没超过上限时返回 true；超过时返回 false，并在积压写出去之后调用 subscription.pump() */
  writable(subscription: Subscription): boolean;
  /** 可写时立即兑现，否则等积压写出去（连接关闭时也兑现） */
  whenWritable(): Promise<void>;
  /** 订阅结束（任何原因），连接把它从自己的表里删掉 */
  forget(subscription: Subscription): void;
  /** 发出了 resync_required（计数用） */
  resynced(): void;
}

export type SubscriptionState = 'pending' | 'active' | 'ended';
// endregion 接口

export class Subscription {
  readonly id: string;
  readonly topic: string;
  readonly apiKey: string;
  readonly owner: SubscriptionOwner;
  /** 订阅时带的 last_seq */
  readonly start: number;
  /** 最后发出的序号 */
  delivered: number;
  state: SubscriptionState = 'pending';
  /** 正在从哪里取事件；补发（另开请求）期间为 null，由补发的代码直接调用 deliver */
  source: EventSource | null = null;
  /** 主题那一侧在订阅结束时要做的清理（从订阅列表里移除），由主题在接手时设置 */
  onEnd: () => void = () => {};
  /** 积压期间没发出去的在线人数，只留最新的 */
  #presence: number | null = null;
  /** 报告过「事件来源给错了序号」的位置 */
  #reportedAt = 0;

  constructor(owner: SubscriptionOwner, id: string, topic: string, apiKey: string, start: number) {
    this.owner = owner;
    this.id = id;
    this.topic = topic;
    this.apiKey = apiKey;
    this.start = start;
    this.delivered = start;
  }

  get ended(): boolean {
    return this.state === 'ended';
  }

  // region 发送
  /** 订阅建立：发 subscribed */
  confirm(): void {
    if (this.state !== 'pending') return;
    this.state = 'active';
    this.owner.send({ type: 'subscribed', id: this.id, topic: this.topic, last_seq: this.start });
  }

  /** 从事件来源取事件发出去，直到追上、积压超过上限、或者订阅结束；追上之后补发欠着的在线人数 */
  pump(): void {
    while (this.state === 'active' && this.source !== null) {
      const wanted = this.delivered + 1;
      const next = this.source.eventAt(wanted);
      if (next === 'pending') {
        if (this.#presence !== null) this.presence(this.#presence);
        return;
      }
      if (next === 'ended') return this.end('ended');
      if (next === 'trimmed') return this.resync();
      // 事件来源给错了序号：deliver 不会发它，delivered 不动，再取还是同一个，只能停下
      if (next.seq !== wanted) return this.#reportWrongSeq(wanted, next.seq);
      if (!this.owner.writable(this)) return;
      this.deliver(next);
    }
  }

  /** 同一个位置只报一次：之后每来一个新事件都会再调用 pump，不能每次都打一行 */
  #reportWrongSeq(wanted: number, actual: number): void {
    if (this.#reportedAt === wanted) return;
    this.#reportedAt = wanted;
    console.error(
      `订阅 ${this.id}（${this.topic}）停在序号 ${wanted - 1}：eventAt(${wanted}) 返回了序号 ${actual} 的事件。` +
        'eventAt(n) 只能返回序号正好是 n 的事件，检查事件来源有没有存进重复或跳号的事件',
    );
  }

  /** 发一个事件。调用方保证连接可写；序号不是正好下一个的不发（补发和实时衔接处的去重） */
  deliver(event: TopicEvent): void {
    if (this.state !== 'active' || event.seq !== this.delivered + 1) return;
    this.owner.send({ type: 'event', id: this.id, ...event });
    this.delivered = event.seq;
  }

  /** 人数变化由别的连接引起，对方不读也会一直来：积压时只记下最新的一个，写得出去了再由 pump 发 */
  presence(count: number): void {
    if (this.state !== 'active') return;
    this.#presence = count;
    if (!this.owner.writable(this)) return;
    this.#presence = null;
    this.owner.send({ type: 'presence', id: this.id, count });
  }
  // endregion 发送

  // region 结束
  /** 正常结束：发 unsubscribed */
  end(reason: UnsubscribeReason): void {
    if (this.state === 'ended') return;
    this.finish({ type: 'unsubscribed', id: this.id, reason, last_seq: this.delivered });
  }

  /** 落后太多：发 resync_required，客户端按 last_seq 重新订阅 */
  resync(): void {
    if (this.state === 'ended') return;
    this.owner.resynced();
    this.finish({ type: 'resync_required', id: this.id, last_seq: this.delivered });
  }

  /** 建立失败：发带编号的 error，没有 subscribed */
  fail(code: ErrorCode, message: string): void {
    if (this.state === 'ended') return;
    this.finish({ type: 'error', id: this.id, code, message });
  }

  /** 连接已经断开：不发任何消息，只清理 */
  drop(): void {
    if (this.state === 'ended') return;
    this.finish(null);
  }

  private finish(last: ServerMessage | null): void {
    this.state = 'ended';
    // 先从连接的表里删掉再发最后一条：客户端收到它时，这个编号已经可以再用
    this.owner.forget(this);
    if (last !== null) this.owner.send(last);
    this.onEnd();
  }
  // endregion 结束
}
