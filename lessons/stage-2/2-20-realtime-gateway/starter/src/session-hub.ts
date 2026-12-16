/* eslint-disable @typescript-eslint/no-unused-vars, no-unused-private-class-members, @typescript-eslint/require-await -- 起始代码保留了完整的参数和字段，实现时会用到 */
// 会话主题：会话里多了一个任务时通知所有订阅这个会话的客户端，另外报告在线人数。规格第 6 节、8.3、8.4。
// 序号是任务在会话里的位置，从上游的会话消息算出来；Redis 只负责「有新东西了」的提醒，丢了回上游补。
import { randomUUID } from 'node:crypto';
import type { Bus, BusMessage } from './bus.ts';
import type { Logger } from './logger.ts';
import type { TopicEvent } from './protocol.ts';
import type { EventSource, Subscription, SubscriptionOwner } from './subscription.ts';
import { todo, todoMessage } from './todo.ts';
import { UpstreamError, type Upstream, type UpstreamMessage } from './upstream.ts';

// region 选项
export interface SessionHubsOptions {
  upstream: Upstream;
  bus: Bus;
  log: Logger;
  presenceTtlMs: number;
}

/** 第 n 条 user 消息就是序号为 n 的任务 */
export function runsOf(messages: readonly UpstreamMessage[]): TopicEvent[] {
  return messages
    .filter((message) => message.role === 'user')
    .map((message, index) => ({
      seq: index + 1,
      event: 'run.created',
      at: message.created_at,
      data: { run_id: message.run_id, input: message.content },
    }));
}
// endregion 选项

export class SessionHubs {
  readonly #hubs = new Map<string, SessionHub>();
  readonly #options: SessionHubsOptions;
  /** 本实例的编号，在线人数按实例分别记 */
  readonly instance = randomUUID();
  #timer: NodeJS.Timeout;

  constructor(options: SessionHubsOptions) {
    this.#options = options;
    // 定时重报本实例的人数、清掉过期的其他实例
    this.#timer = setInterval(
      () => {
        for (const hub of this.#hubs.values()) hub.tick();
      },
      Math.max(1, Math.floor(options.presenceTtlMs / 3)),
    );
    this.#timer.unref();
  }

  // region 订阅
  attach(subscription: Subscription, sessionId: string): void {
    let hub = this.#hubs.get(sessionId);
    if (hub === undefined) {
      const created = new SessionHub(sessionId, this.instance, this.#options, () => {
        if (this.#hubs.get(sessionId) === created) this.#hubs.delete(sessionId);
      });
      hub = created;
      this.#hubs.set(sessionId, hub);
    }
    void hub.attach(subscription);
  }
  // endregion 订阅

  // region 发布
  /**
   * 经网关发起的任务（http.ts 在上游返回 201 后调用）。
   * 第 3 步：用这个密钥读上游的会话消息，runsOf 算出这个任务的序号，交给本实例这个会话的 hub.receive。
   * 第 7 步：再用 bus.publish 发布给其他实例。读消息、发布失败都只记日志，不影响发起任务的响应
   */
  async runCreated(apiKey: string, sessionId: string, runId: string): Promise<void> {
    return todo(3, '实现 session-hub.ts 的 SessionHubs.runCreated');
  }

  /** 和 Redis 的连接恢复后：断线期间的通知可能丢了，每个会话回上游读一次 */
  repairAll(): void {
    for (const hub of this.#hubs.values()) {
      void hub.repair();
      hub.announce();
    }
  }
  // endregion 发布

  close(): void {
    clearInterval(this.#timer);
    for (const hub of [...this.#hubs.values()]) hub.dispose();
  }
}

/**
 * 一个会话：本实例上订阅它的那些订阅、已知的任务列表、在线人数。字段按需要自己加。
 * 订阅带着自己的序号来取事件（eventAt）；任务列表有新内容时调用每个订阅的 pump()。
 */
class SessionHub implements EventSource {
  readonly #sessionId: string;
  readonly #instance: string;
  readonly #options: SessionHubsOptions;
  readonly #onDispose: () => void;
  #ready: Promise<void>;

  constructor(
    sessionId: string,
    instance: string,
    options: SessionHubsOptions,
    onDispose: () => void,
  ) {
    this.#sessionId = sessionId;
    this.#instance = instance;
    this.#options = options;
    this.#onDispose = onDispose;
    // 先开始接收实时通知，再读上游：读的期间发起的任务不会漏掉
    this.#ready = options.bus.subscribe(sessionId, (message) => this.#onBus(message));
  }

  // region 订阅
  /**
   * 第 2 步：等 #ready；用订阅的密钥读上游会话消息（fetchMessages）：抛 UpstreamError → upstream_unavailable，
   * null → not_found；成功后 confirm()，设置 source 为这个 hub 并 pump()，再发 presence。
   * 第 4 步：last_seq 比会话里的任务数还大 → invalid_cursor。
   * 设置 subscription.onEnd：订阅结束时移除它、更新在线人数；没人订阅了就 dispose()
   */
  async attach(subscription: Subscription): Promise<void> {
    subscription.fail(
      'invalid_message',
      todoMessage(2, '实现 session-hub.ts 的 SessionHub.attach'),
    );
  }

  /** 第 2 步：序号为 seq 的任务；还没有返回 'pending'（会话的任务全部留着，不会 trimmed） */
  eventAt(seq: number): TopicEvent | 'pending' {
    return todo(2, '实现 session-hub.ts 的 SessionHub.eventAt');
  }

  /** 第 2 步：调用 onDispose、结束还挂着的订阅（drop）、取消总线订阅；可以重复调用 */
  dispose(): void {}
  // endregion 订阅

  // region 任务通知
  /** 第 3 步：收到一个通知：正好是下一个就加进列表并叫醒订阅；序号跳了就 repair()；旧的丢弃 */
  receive(event: TopicEvent): void {
    todo(3, '实现 session-hub.ts 的 SessionHub.receive');
  }

  /** 第 3 步：回上游读会话消息补齐列表；同一时间只读一次，读的期间又要求补，读完再来一次 */
  async repair(): Promise<void> {
    return todo(3, '实现 session-hub.ts 的 SessionHub.repair');
  }
  // endregion 任务通知

  // region 在线人数
  /** 第 7 步：总线上的消息。run.created 交给 receive；presence 记下其他实例的人数（instance 是自己时忽略） */
  #onBus(message: BusMessage): void {}

  /** 第 7 步：本实例还有人时，把本实例的人数发布出去 */
  announce(): void {}

  /** 第 7 步：定时调用：重报本实例的人数，作废超过 presenceTtlMs 没更新的其他实例 */
  tick(): void {}
  // endregion 在线人数
}
