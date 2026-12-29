/**
 * 一次运行的回答，给页面上的几个面板共用。组件里这样读：
 *   const snapshot = useSyncExternalStore(feed.subscribe, feed.getSnapshot);
 */

export interface RunEvent {
  seq: number; // 每次运行从 1 开始，一条加 1
  text: string;
  last?: boolean; // 最后一条
}

export interface Connection {
  close(): void;
}

/**
 * 从 after 之后的那一条开始推送。close() 以后，已经在路上的事件仍可能送到。
 * 重放时偶尔会漏掉中间的一条，服务端发现以后，从漏掉的那条起再送一遍。
 */
export type Connect = (
  runId: string,
  after: number,
  onEvent: (event: RunEvent) => void,
) => Connection;

export interface Snapshot {
  runId: string;
  seq: number; // 收到第几条了
  text: string;
  done: boolean;
}

export class RunFeed {
  private readonly connect: Connect;
  // region subscribe
  private readonly listeners = new Set<() => void>();
  private snapshot: Snapshot;
  private connection: Connection | undefined;

  constructor(connect: Connect, runId: string) {
    this.connect = connect;
    this.snapshot = { runId, seq: 0, text: '', done: false };
  }

  getSnapshot = (): Snapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.connection) this.open();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  };

  private close(): void {
    this.connection?.close();
    this.connection = undefined;
  }
  // endregion subscribe

  /** 换成看另一次运行。 */
  select(runId: string): void {
    this.snapshot = { runId, seq: 0, text: '', done: false };
    this.open();
    this.notify();
  }

  private open(): void {
    this.connection = this.connect(this.snapshot.runId, 0, (event) => this.receive(event));
  }

  // region receive
  private receive(event: RunEvent): void {
    const { runId, text } = this.snapshot;
    this.snapshot = {
      runId,
      seq: event.seq,
      text: text + event.text,
      done: event.last ?? false,
    };
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
  // endregion receive
}
