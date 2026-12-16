/* eslint-disable @typescript-eslint/no-unused-vars, no-unused-private-class-members -- 起始代码保留了完整的参数和字段，实现时会用到 */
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
import { todo, todoMessage } from './todo.ts';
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

  constructor(options: RunFeedOptions) {
    this.#options = options;
  }

  /**
   * 起始代码：每个订阅各建一条 RunFeed（各连一次上游）。
   * 第 3 步改成按「密钥的哈希 + 任务 id」共用；RunFeed 断开时调用 onDispose，要同步地把它从表里删掉
   */
  attach(subscription: Subscription, runId: string): void {
    const feed = new RunFeed(subscription.apiKey, runId, this.#options, () => {});
    feed.attach(subscription);
  }

  /** 网关退出时断开所有上游连接 */
  disposeAll(): void {}
}
// endregion 注册表

/**
 * 一个任务（对一个密钥）的上游事件流。状态、缓存、订阅列表等字段按需要自己加。
 * 订阅不是被推事件，而是带着自己的序号来取：收到新事件后调用每个订阅的 pump()，它会回头调用 eventAt。
 */
export class RunFeed implements EventSource {
  readonly #apiKey: string;
  readonly #runId: string;
  readonly #options: RunFeedOptions;
  readonly #onDispose: () => void;

  constructor(apiKey: string, runId: string, options: RunFeedOptions, onDispose: () => void) {
    this.#apiKey = apiKey;
    this.#runId = runId;
    this.#options = options;
    this.#onDispose = onDispose;
  }

  /**
   * 接入一个订阅。设置 subscription.onEnd（订阅结束时要从这里移除）；
   * 第一次接入时用 upstream.openEvents 打开上游（游标是 subscription.start），按状态码：
   * 200 → confirm() 后开始读事件；204 → confirm() 后 end('ended')；404 → not_found；400 → invalid_cursor；
   * 其余和抛出的 UpstreamError → upstream_unavailable
   */
  attach(subscription: Subscription): void {
    subscription.fail('invalid_message', todoMessage(2, '实现 run-feed.ts 的 RunFeed'));
  }

  /** 订阅来取序号为 seq 的事件：还没收到返回 'pending'，被挤出缓存返回 'trimmed'，任务结束后没有了返回 'ended' */
  eventAt(seq: number): TopicEvent | 'pending' | 'trimmed' | 'ended' {
    return todo(2, '实现 run-feed.ts 的 RunFeed.eventAt');
  }

  /** 断开上游、结束还挂着的订阅（drop），并调用 onDispose；可以重复调用 */
  dispose(): void {}
}
