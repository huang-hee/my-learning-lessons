// 任务主题：同一个密钥对同一个任务的所有订阅共用一条上游事件流，缓存最近的事件，
// 断线、重复、缺口都在这里消化掉，客户端只看到连续的序号。规格第 5 节。
//
// 第 2 步：RunFeed 打开上游事件流、按状态码回 subscribed 或 error、把收到的事件交给订阅自己来取（eventAt）。
// 第 3 步：RunFeeds.attach 改成共用：同一个密钥、同一个任务只开一条；没人订阅后保留 idleMs 再断开。
// 第 4 步：缓存最近 bufferSize 个事件，缓存接不上的另开请求补发；上游断线重连、重复丢弃、缺口重连。
import { sha256 } from './auth.ts';
import type { Logger } from './logger.ts';
import type { TopicEvent } from './protocol.ts';
import type { EventSource, Subscription } from './subscription.ts';
import { UpstreamError, type Upstream, type UpstreamEvent } from './upstream.ts';

// region 选项
export interface RunFeedOptions {
  upstream: Upstream;
  log: Logger;
  bufferSize: number;
  idleMs: number;
  retryMs: number;
  maxRetries: number;
}

const TERMINAL = new Set(['run.completed', 'run.failed', 'run.cancelled']);

function toTopicEvent(event: UpstreamEvent): TopicEvent {
  return { seq: event.seq, event: event.type, at: event.at, data: event.data };
}
// endregion 选项

// region 注册表
/** 按「密钥的哈希 + 任务 id」找到共用的那条上游连接；不同密钥不共用，否则会绕过上游的归属检查 */
export class RunFeeds {
  readonly #feeds = new Map<string, RunFeed>();
  readonly #options: RunFeedOptions;

  constructor(options: RunFeedOptions) {
    this.#options = options;
  }

  attach(subscription: Subscription, runId: string): void {
    const key = `${sha256(subscription.apiKey)}:${runId}`;
    let feed = this.#feeds.get(key);
    if (feed === undefined) {
      // 断开时同步地从表里删掉自己：之后来的订阅一定会建一条新的，不会接到正在断开的那条上
      const created = new RunFeed(subscription.apiKey, runId, this.#options, () => {
        if (this.#feeds.get(key) === created) this.#feeds.delete(key);
      });
      feed = created;
      this.#feeds.set(key, feed);
    }
    feed.attach(subscription);
  }

  disposeAll(): void {
    for (const feed of [...this.#feeds.values()]) feed.dispose();
  }
}
// endregion 注册表

type FeedState = 'idle' | 'opening' | 'open' | 'ended' | 'disposed';

export class RunFeed implements EventSource {
  readonly #apiKey: string;
  readonly #runId: string;
  readonly #options: RunFeedOptions;
  readonly #onDispose: () => void;

  #state: FeedState = 'idle';
  /** 已收到的最后序号；state 为 idle、opening 时还不知道 */
  #lastSeq = 0;
  /** 打开以来收到的事件，序号连续，最后一个的序号等于 #lastSeq（第 4 步才限制个数） */
  #buffer: TopicEvent[] = [];
  /** 在接收实时事件的订阅 */
  readonly #members = new Set<Subscription>();
  /** 等第一次打开上游的结果 */
  #waiting: Subscription[] = [];
  #controller: AbortController | null = null;
  #timer: NodeJS.Timeout | null = null;

  constructor(apiKey: string, runId: string, options: RunFeedOptions, onDispose: () => void) {
    this.#apiKey = apiKey;
    this.#runId = runId;
    this.#options = options;
    this.#onDispose = onDispose;
  }

  // region 接入与释放
  attach(subscription: Subscription): void {
    if (this.#state === 'disposed') throw new Error('RunFeed 已经断开，不能再接新的订阅');
    this.#clearTimer();
    subscription.onEnd = () => this.#detach(subscription);
    if (this.#state === 'idle') {
      this.#waiting.push(subscription);
      void this.#open(subscription.start);
    } else if (this.#state === 'opening') {
      this.#waiting.push(subscription);
    } else {
      this.#join(subscription);
    }
  }

  #detach(subscription: Subscription): void {
    this.#members.delete(subscription);
    this.#waiting = this.#waiting.filter((item) => item !== subscription);
    if (this.#state === 'disposed') return;
    if (this.#members.size + this.#waiting.length > 0) return;
    // 最后一个订阅走了：保留一会儿，期间有人来就接着用
    if (this.#options.idleMs === 0) {
      this.dispose();
    } else {
      this.#clearTimer();
      this.#timer = setTimeout(() => this.dispose(), this.#options.idleMs);
    }
  }

  dispose(): void {
    if (this.#state === 'disposed') return;
    this.#state = 'disposed';
    this.#onDispose();
    this.#clearTimer();
    this.#controller?.abort();
    for (const subscription of [...this.#members, ...this.#waiting]) subscription.drop();
  }

  #clearTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
  // endregion 接入与释放

  // region 第一次打开
  async #open(cursor: number): Promise<void> {
    this.#state = 'opening';
    const controller = new AbortController();
    this.#controller = controller;
    let result;
    try {
      result = await this.#options.upstream.openEvents(
        this.#apiKey,
        this.#runId,
        cursor,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#failWaiting(() => true, 'upstream_unavailable', describe(error));
      return;
    }
    if (controller.signal.aborted) return;
    if (result.status === 200 && 'events' in result) {
      this.#lastSeq = cursor;
      this.#state = 'open';
      this.#admitWaiting();
      void this.#pump(result.events, controller);
    } else if (result.status === 204) {
      this.#lastSeq = cursor;
      this.#state = 'ended';
      this.#admitWaiting();
    } else if (result.status === 404) {
      this.#failWaiting(() => true, 'not_found', '任务不存在，或不属于这个密钥');
    } else if (result.status === 400) {
      // 只有带着这个游标的订阅出错；带别的游标的重新打开
      this.#failWaiting(
        (item) => item.start === cursor,
        'invalid_cursor',
        'last_seq 超过了任务的最后序号',
      );
    } else {
      this.#failWaiting(() => true, 'upstream_unavailable', `上游返回 ${result.status}`);
    }
  }

  #admitWaiting(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const subscription of waiting) this.#join(subscription);
  }

  #failWaiting(
    match: (subscription: Subscription) => boolean,
    code: 'not_found' | 'invalid_cursor' | 'upstream_unavailable',
    message: string,
  ): void {
    const waiting = this.#waiting;
    const rest = waiting.filter((item) => !match(item));
    // 先把剩下的留在等待列表里，下面 fail 触发 #detach 时才不会以为没人了而断开
    this.#waiting = rest;
    this.#state = 'idle';
    for (const subscription of waiting) if (match(subscription)) subscription.fail(code, message);
    if (this.#state !== 'idle') return;
    const next = this.#waiting[0];
    if (next !== undefined) void this.#open(next.start);
  }
  // endregion 第一次打开

  // region 接上订阅
  /** 已知最后序号时接入一个订阅：缓存接得上就从缓存取 */
  #join(subscription: Subscription): void {
    if (subscription.ended) return;
    if (!this.#covers(subscription.delivered)) {
      // 第 4 步再另开请求补发；现在先当作上游给不了
      subscription.fail('upstream_unavailable', '缓存里没有这个序号之后的事件');
      return;
    }
    subscription.confirm();
    this.#follow(subscription);
  }

  /** 从此由这个订阅自己按序号从缓存里取（快的一直跟在最新事件后面，慢的落在后面） */
  #follow(subscription: Subscription): void {
    subscription.source = this;
    this.#members.add(subscription);
    subscription.pump();
  }

  #firstBuffered(): number {
    return this.#lastSeq - this.#buffer.length + 1;
  }

  /**
   * 缓存能接上这个序号：不早于缓存第一个事件的前一个，也不晚于已收到的最后一个。
   * 比最后一个还新的交给上游判断：可能只是网关还没收到，也可能是客户端带错了，上游会回 400
   */
  #covers(seq: number): boolean {
    return seq >= this.#firstBuffered() - 1 && seq <= this.#lastSeq;
  }

  eventAt(seq: number): TopicEvent | 'pending' | 'trimmed' | 'ended' {
    if (seq > this.#lastSeq) return this.#state === 'ended' ? 'ended' : 'pending';
    const first = this.#firstBuffered();
    return seq < first ? 'trimmed' : this.#buffer[seq - first]!;
  }
  // endregion 接上订阅

  // region 实时事件
  async #pump(events: AsyncIterable<UpstreamEvent>, controller: AbortController): Promise<void> {
    try {
      for await (const raw of events) {
        if (controller.signal.aborted) return;
        this.#accept(toTopicEvent(raw));
        if (this.#state === 'ended') return;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#options.log.warn({ err: describe(error), run: this.#runId }, '上游事件流中断');
    }
    if (controller.signal.aborted || this.#state === 'disposed') return;
    // 第 4 步再做断线重连；现在上游没把任务发完就断了，只能结束这些订阅
    for (const subscription of [...this.#members]) subscription.end('upstream_unavailable');
    this.dispose();
  }

  #accept(event: TopicEvent): void {
    this.#lastSeq = event.seq;
    this.#buffer.push(event);
    if (TERMINAL.has(event.event)) this.#state = 'ended';
    for (const subscription of [...this.#members]) subscription.pump();
  }
  // endregion 实时事件
}

function describe(error: unknown): string {
  return error instanceof UpstreamError || error instanceof Error ? error.message : String(error);
}
