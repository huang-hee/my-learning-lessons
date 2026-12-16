// 任务主题：同一个密钥对同一个任务的所有订阅共用一条上游事件流，缓存最近的事件，
// 断线、重复、缺口都在这里消化掉，客户端只看到连续的序号。规格第 5 节。
//
// 第 2 步：RunFeed 打开上游事件流、按状态码回 subscribed 或 error、把收到的事件交给订阅自己来取（eventAt）。
// 第 3 步：RunFeeds.attach 改成共用：同一个密钥、同一个任务只开一条；没人订阅后保留 idleMs 再断开。
// 第 4 步：缓存最近 bufferSize 个事件，缓存接不上的另开请求补发；上游断线重连、重复丢弃、缺口重连。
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
export class RunFeeds {
  readonly #options: RunFeedOptions;
  readonly #feeds = new Set<RunFeed>();

  constructor(options: RunFeedOptions) {
    this.#options = options;
  }

  /** 第 2 步：每个订阅各建一条 RunFeed（各连一次上游） */
  attach(subscription: Subscription, runId: string): void {
    const feed = new RunFeed(subscription.apiKey, runId, this.#options, () =>
      this.#feeds.delete(feed),
    );
    this.#feeds.add(feed);
    feed.attach(subscription);
  }

  disposeAll(): void {
    for (const feed of [...this.#feeds]) feed.dispose();
  }
}
// endregion 注册表

/** 第 2 步：一条 RunFeed 只服务一个订阅，收到的事件全部留着 */
export class RunFeed implements EventSource {
  readonly #apiKey: string;
  readonly #runId: string;
  readonly #options: RunFeedOptions;
  readonly #onDispose: () => void;
  #state: 'opening' | 'open' | 'ended' | 'disposed' = 'opening';
  /** 打开上游时的游标：缓存里第一个事件的序号是它加 1 */
  #cursor = 0;
  #lastSeq = 0;
  #buffer: TopicEvent[] = [];
  #subscription: Subscription | null = null;
  readonly #controller = new AbortController();

  constructor(apiKey: string, runId: string, options: RunFeedOptions, onDispose: () => void) {
    this.#apiKey = apiKey;
    this.#runId = runId;
    this.#options = options;
    this.#onDispose = onDispose;
  }

  attach(subscription: Subscription): void {
    this.#subscription = subscription;
    subscription.onEnd = () => this.dispose();
    void this.#open(subscription);
  }

  async #open(subscription: Subscription): Promise<void> {
    const signal = this.#controller.signal;
    let result;
    try {
      result = await this.#options.upstream.openEvents(
        this.#apiKey,
        this.#runId,
        subscription.start,
        signal,
      );
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof UpstreamError ? error.message : String(error);
      return subscription.fail('upstream_unavailable', reason);
    }
    if (signal.aborted) return;
    if (result.status === 404)
      return subscription.fail('not_found', '任务不存在，或不属于这个密钥');
    if (result.status === 400)
      return subscription.fail('invalid_cursor', 'last_seq 超过了任务的最后序号');
    if (result.status !== 200 && result.status !== 204) {
      return subscription.fail('upstream_unavailable', `上游返回 ${result.status}`);
    }
    this.#cursor = subscription.start;
    this.#lastSeq = subscription.start;
    this.#state = result.status === 204 ? 'ended' : 'open';
    subscription.confirm();
    subscription.source = this;
    subscription.pump();
    if ('events' in result) void this.#pump(result.events);
  }

  eventAt(seq: number): TopicEvent | 'pending' | 'trimmed' | 'ended' {
    if (seq > this.#lastSeq) return this.#state === 'ended' ? 'ended' : 'pending';
    return this.#buffer[seq - this.#cursor - 1] ?? 'trimmed';
  }

  async #pump(events: AsyncIterable<UpstreamEvent>): Promise<void> {
    try {
      for await (const raw of events) {
        if (this.#controller.signal.aborted) return;
        const event = toTopicEvent(raw);
        this.#lastSeq = event.seq;
        this.#buffer.push(event);
        if (TERMINAL.has(event.event)) this.#state = 'ended';
        this.#subscription?.pump();
      }
    } catch (error) {
      if (this.#controller.signal.aborted) return;
      this.#options.log.warn({ err: (error as Error).message, run: this.#runId }, '上游事件流中断');
    }
    // 第 4 步再做断线重连；现在上游没把任务发完就断了，只能结束这个订阅
    if (this.#state !== 'ended') this.#subscription?.end('upstream_unavailable');
  }

  dispose(): void {
    if (this.#state === 'disposed') return;
    this.#state = 'disposed';
    this.#controller.abort();
    this.#onDispose();
    this.#subscription?.drop();
  }
}
