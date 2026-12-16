// 会话主题：会话里多了一个任务时通知所有订阅这个会话的客户端，另外报告在线人数。规格第 6 节、8.3、8.4。
// 序号是任务在会话里的位置，从上游的会话消息算出来；Redis 只负责「有新东西了」的提醒，丢了回上游补。
import { randomUUID } from 'node:crypto';
import type { Bus, BusMessage } from './bus.ts';
import type { Logger } from './logger.ts';
import type { TopicEvent } from './protocol.ts';
import type { EventSource, Subscription, SubscriptionOwner } from './subscription.ts';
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
  /** 经网关发起的任务：算出序号，先发给本实例的订阅，再发布给其他实例 */
  async runCreated(apiKey: string, sessionId: string, runId: string): Promise<void> {
    let messages: UpstreamMessage[] | null;
    try {
      messages = await this.#options.upstream.fetchMessages(apiKey, sessionId);
    } catch (error) {
      this.#options.log.warn({ err: (error as Error).message }, '读取会话消息失败，这次不通知');
      return;
    }
    const event = runsOf(messages ?? []).find((item) => item.data['run_id'] === runId);
    if (event === undefined) return;
    this.#hubs.get(sessionId)?.receive(event);
    try {
      await this.#options.bus.publish({
        kind: 'run.created',
        session_id: sessionId,
        seq: event.seq,
        run_id: runId,
        input: String(event.data['input']),
        at: event.at,
      });
    } catch (error) {
      this.#options.log.warn(
        { err: (error as Error).message },
        '发布会话通知失败，其他实例稍后回上游补',
      );
    }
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

class SessionHub implements EventSource {
  readonly #sessionId: string;
  readonly #instance: string;
  readonly #options: SessionHubsOptions;
  readonly #onDispose: () => void;
  /** 已知的任务，下标 i 是序号 i + 1，从 1 开始连续 */
  #runs: TopicEvent[] = [];
  readonly #members = new Set<Subscription>();
  readonly #pending = new Set<Subscription>();
  /** 其他实例报来的人数 */
  readonly #remote = new Map<string, { count: number; expiresAt: number }>();
  #ready: Promise<void>;
  #lastTotal = 0;
  #lastLocal = 0;
  #repairing: Promise<void> | null = null;
  #repairAgain = false;
  #disposed = false;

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
  async attach(subscription: Subscription): Promise<void> {
    this.#pending.add(subscription);
    subscription.onEnd = () => this.#detach(subscription);
    await this.#ready;
    if (subscription.ended) return;
    let messages: UpstreamMessage[] | null;
    try {
      messages = await this.#options.upstream.fetchMessages(subscription.apiKey, this.#sessionId);
    } catch (error) {
      const reason = error instanceof UpstreamError ? error.message : String(error);
      return subscription.fail('upstream_unavailable', reason);
    }
    if (subscription.ended) return;
    if (messages === null) return subscription.fail('not_found', '会话不存在，或不属于这个密钥');
    this.#merge(runsOf(messages));
    if (subscription.start > this.#runs.length) {
      return subscription.fail('invalid_cursor', 'last_seq 超过了会话里的任务数');
    }
    this.#pending.delete(subscription);
    subscription.confirm();
    subscription.source = this;
    this.#members.add(subscription);
    subscription.pump();
    if (subscription.ended) return;
    // 人数没变（同一条连接又订阅了一次）时，只告诉新来的这个
    if (!this.#presenceChanged()) subscription.presence(this.#lastTotal);
  }

  #detach(subscription: Subscription): void {
    this.#pending.delete(subscription);
    this.#members.delete(subscription);
    if (this.#members.size + this.#pending.size === 0) {
      this.dispose();
      return;
    }
    this.#presenceChanged();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#onDispose();
    for (const subscription of [...this.#members, ...this.#pending]) subscription.drop();
    this.#publishPresence(0);
    void this.#options.bus.unsubscribe(this.#sessionId);
  }
  // endregion 订阅

  // region 任务通知
  /** 用一份更完整的任务列表更新已知的，并把新的发给每个订阅 */
  #merge(runs: TopicEvent[]): void {
    if (runs.length <= this.#runs.length) return;
    this.#runs = runs;
    this.#flush();
  }

  #flush(): void {
    for (const subscription of [...this.#members]) subscription.pump();
  }

  /** 会话的任务全部留着，不会被挤出去；会话也没有「结束」 */
  eventAt(seq: number): TopicEvent | 'pending' {
    return this.#runs[seq - 1] ?? 'pending';
  }

  /** 收到一个通知：正好是下一个就直接发；跳号了回上游补；旧的丢弃 */
  receive(event: TopicEvent): void {
    if (event.seq <= this.#runs.length) return;
    if (event.seq === this.#runs.length + 1) {
      this.#runs.push(event);
      this.#flush();
      return;
    }
    void this.repair();
  }

  /** 回上游读取会话消息补齐。同时只有一次在读；读的期间又要求补，读完再来一次 */
  async repair(): Promise<void> {
    if (this.#repairing !== null) {
      this.#repairAgain = true;
      return this.#repairing;
    }
    this.#repairing = (async () => {
      do {
        this.#repairAgain = false;
        const reader = [...this.#members][0] ?? [...this.#pending][0];
        if (reader === undefined || this.#disposed) break;
        try {
          const messages = await this.#options.upstream.fetchMessages(
            reader.apiKey,
            this.#sessionId,
          );
          if (messages !== null) this.#merge(runsOf(messages));
        } catch (error) {
          this.#options.log.warn({ err: (error as Error).message }, '补齐会话通知失败');
        }
      } while (this.#repairAgain);
    })();
    try {
      await this.#repairing;
    } finally {
      this.#repairing = null;
    }
  }
  // endregion 任务通知

  // region 在线人数
  #onBus(message: BusMessage): void {
    if (this.#disposed) return;
    if (message.kind === 'run.created') {
      this.receive({
        seq: message.seq,
        event: 'run.created',
        at: message.at,
        data: { run_id: message.run_id, input: message.input },
      });
      return;
    }
    if (message.instance === this.#instance) return;
    const known = this.#remote.has(message.instance);
    if (message.count === 0) this.#remote.delete(message.instance);
    else
      this.#remote.set(message.instance, {
        count: message.count,
        expiresAt: Date.now() + this.#options.presenceTtlMs,
      });
    // 新加入的实例不用等下一个周期才知道这里有多少人
    if (!known && message.count > 0) this.announce();
    this.#presenceChanged();
  }

  /** 本实例的人数：订阅着这个会话的连接数，同一条连接订阅多次算一次 */
  #localCount(): number {
    const owners = new Set<SubscriptionOwner>();
    for (const subscription of this.#members) owners.add(subscription.owner);
    return owners.size;
  }

  /** 重新算合计；变了就告诉每个订阅，本实例的人数变了就发布出去。返回合计有没有变 */
  #presenceChanged(): boolean {
    const local = this.#localCount();
    if (local !== this.#lastLocal) {
      this.#lastLocal = local;
      this.#publishPresence(local);
    }
    let total = local;
    for (const entry of this.#remote.values()) total += entry.count;
    if (total === this.#lastTotal) return false;
    this.#lastTotal = total;
    for (const subscription of this.#members) subscription.presence(total);
    return true;
  }

  announce(): void {
    if (this.#lastLocal > 0) this.#publishPresence(this.#lastLocal);
  }

  #publishPresence(count: number): void {
    this.#options.bus
      .publish({ kind: 'presence', session_id: this.#sessionId, instance: this.#instance, count })
      .catch(() => {});
  }

  /** 定时：重报本实例的人数，作废太久没更新的其他实例 */
  tick(): void {
    const now = Date.now();
    for (const [instance, entry] of this.#remote)
      if (entry.expiresAt <= now) this.#remote.delete(instance);
    this.announce();
    this.#presenceChanged();
  }
  // endregion 在线人数
}
