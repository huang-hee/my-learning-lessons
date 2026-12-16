// 任务主题：同一个密钥对同一个任务的所有订阅共用一条上游事件流，缓存最近的事件，
// 断线、重复、缺口都在这里消化掉，客户端只看到连续的序号。规格第 5 节。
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

type FeedState = 'idle' | 'opening' | 'open' | 'retrying' | 'ended' | 'disposed';

export class RunFeed implements EventSource {
  readonly #apiKey: string;
  readonly #runId: string;
  readonly #options: RunFeedOptions;
  readonly #onDispose: () => void;

  #state: FeedState = 'idle';
  /** 已收到的最后序号；state 为 idle、opening 时还不知道 */
  #lastSeq = 0;
  /** 最近的事件，序号连续，最后一个的序号等于 #lastSeq */
  #buffer: TopicEvent[] = [];
  /** 在接收实时事件的订阅 */
  readonly #members = new Set<Subscription>();
  /** 等第一次打开上游的结果 */
  #waiting: Subscription[] = [];
  /** 正在另开请求补发的订阅 */
  readonly #catching = new Map<Subscription, AbortController>();
  #controller: AbortController | null = null;
  #retries = 0;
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
    const catching = this.#catching.get(subscription);
    if (catching !== undefined) {
      catching.abort();
      this.#catching.delete(subscription);
    }
    if (this.#state === 'disposed') return;
    if (this.#members.size + this.#waiting.length + this.#catching.size > 0) return;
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
    for (const controller of this.#catching.values()) controller.abort();
    this.#catching.clear();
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
      this.#retries = 0;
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
  /** 已知最后序号时接入一个订阅：缓存接得上就从缓存取，否则另开请求补发 */
  #join(subscription: Subscription): void {
    if (subscription.ended) return;
    if (!this.#covers(subscription.delivered)) {
      void this.#catchUp(subscription);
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

  // region 补发
  /** 另开一次请求，从这个订阅的序号补起，补到和缓存接上为止 */
  async #catchUp(subscription: Subscription): Promise<void> {
    let failures = 0;
    while (!subscription.ended && this.#state !== 'disposed') {
      const controller = new AbortController();
      this.#catching.set(subscription, controller);
      let result;
      try {
        result = await this.#options.upstream.openEvents(
          this.#apiKey,
          this.#runId,
          subscription.delivered,
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        result = null;
        this.#options.log.warn({ err: describe(error), run: this.#runId }, '补发请求失败');
      }
      if (controller.signal.aborted || subscription.ended) return;
      if (result?.status === 400)
        return subscription.fail('invalid_cursor', 'last_seq 超过了任务的最后序号');
      if (result?.status === 404)
        return subscription.fail('not_found', '任务不存在，或不属于这个密钥');
      if (result?.status === 204) {
        subscription.confirm();
        return subscription.end('ended');
      }
      if (result !== null && result.status === 200 && 'events' in result) {
        subscription.confirm();
        failures = 0;
        if ((await this.#readCatchUp(subscription, result.events, controller)) === 'done') return;
      } else {
        failures += 1;
      }
      if (failures > this.#options.maxRetries) {
        this.#catching.delete(subscription);
        if (subscription.state === 'pending')
          subscription.fail('upstream_unavailable', '上游暂时不可用');
        else subscription.end('upstream_unavailable');
        return;
      }
      if (failures > 0) await delay(this.#backoff(failures));
    }
  }

  /** 读补发的事件流。返回 done 表示这个订阅已经接上或结束；again 表示要从已发出的序号再请求一次 */
  async #readCatchUp(
    subscription: Subscription,
    events: AsyncIterable<UpstreamEvent>,
    controller: AbortController,
  ): Promise<'done' | 'again'> {
    try {
      for await (const raw of events) {
        if (controller.signal.aborted || subscription.ended) return 'done';
        if (raw.seq <= subscription.delivered) continue;
        // 补发的流上也可能有缺口：从已发出的序号重新请求
        if (raw.seq > subscription.delivered + 1) break;
        // 补发同样受积压上限约束：等连接把积压写出去再发，期间不读上游，上游也跟着停下
        await subscription.owner.whenWritable();
        if (controller.signal.aborted || subscription.ended) return 'done';
        subscription.deliver(toTopicEvent(raw));
        if (TERMINAL.has(raw.type)) {
          this.#catching.delete(subscription);
          controller.abort();
          subscription.end('ended');
          return 'done';
        }
        if (
          this.#state !== 'idle' &&
          this.#state !== 'opening' &&
          this.#covers(subscription.delivered)
        ) {
          this.#catching.delete(subscription);
          controller.abort();
          this.#follow(subscription);
          return 'done';
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return 'done';
      this.#options.log.warn({ err: describe(error), run: this.#runId }, '补发的事件流中断');
    }
    controller.abort();
    return 'again';
  }
  // endregion 补发

  // region 实时事件
  async #pump(events: AsyncIterable<UpstreamEvent>, controller: AbortController): Promise<void> {
    let gap = false;
    try {
      for await (const raw of events) {
        if (controller.signal.aborted) return;
        if (raw.seq <= this.#lastSeq) continue; // 重复投递
        if (raw.seq > this.#lastSeq + 1) {
          // 缺口：中间有事件没推过来。丢掉这条连接，按已收到的序号重新要
          gap = true;
          break;
        }
        this.#accept(toTopicEvent(raw));
        if (this.#state === 'ended') return;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#options.log.warn({ err: describe(error), run: this.#runId }, '上游事件流中断');
    }
    if (controller.signal.aborted || this.#state === 'disposed') return;
    controller.abort();
    this.#scheduleReconnect(gap);
  }

  #accept(event: TopicEvent): void {
    this.#lastSeq = event.seq;
    this.#buffer.push(event);
    if (this.#buffer.length > this.#options.bufferSize) this.#buffer.shift();
    if (TERMINAL.has(event.event)) this.#state = 'ended';
    for (const subscription of [...this.#members]) subscription.pump();
  }
  // endregion 实时事件

  // region 重连
  #scheduleReconnect(gap: boolean): void {
    this.#state = 'retrying';
    if (!gap) this.#retries += 1;
    if (this.#retries > this.#options.maxRetries) {
      this.#giveUp();
      return;
    }
    const wait = gap ? 0 : this.#backoff(this.#retries);
    this.#timer = setTimeout(() => void this.#reconnect(), wait);
  }

  async #reconnect(): Promise<void> {
    this.#timer = null;
    const controller = new AbortController();
    this.#controller = controller;
    let result;
    try {
      result = await this.#options.upstream.openEvents(
        this.#apiKey,
        this.#runId,
        this.#lastSeq,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#options.log.warn({ err: describe(error), run: this.#runId }, '重连上游失败');
      this.#scheduleReconnect(false);
      return;
    }
    if (controller.signal.aborted) return;
    if (result.status === 200 && 'events' in result) {
      this.#state = 'open';
      this.#retries = 0;
      void this.#pump(result.events, controller);
    } else if (result.status === 204) {
      // 游标已经是最后一个、任务也结束了：终态事件之前的都收到了，只是终态事件没赶上
      this.#state = 'ended';
      for (const subscription of [...this.#members]) subscription.pump();
    } else if (result.status >= 500) {
      this.#scheduleReconnect(false);
    } else {
      this.#giveUp();
    }
  }

  #giveUp(): void {
    for (const subscription of [...this.#members]) subscription.end('upstream_unavailable');
    for (const subscription of [...this.#catching.keys()]) subscription.end('upstream_unavailable');
    this.dispose();
  }

  /** 第 n 次失败后等 retryMs × 2^(n−1)，在一半到全部之间随机取，把同时重连的请求错开 */
  #backoff(failures: number): number {
    const max = this.#options.retryMs * 2 ** (failures - 1);
    return Math.round(max / 2 + (Math.random() * max) / 2);
  }
  // endregion 重连
}

function describe(error: unknown): string {
  return error instanceof UpstreamError || error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
