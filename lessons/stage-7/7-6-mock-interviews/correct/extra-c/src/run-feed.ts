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

  // region switch
  /** 换成看另一次运行。 */
  select(runId: string): void {
    if (runId === this.snapshot.runId) return;
    this.close();
    this.snapshot = { runId, seq: 0, text: '', done: false };
    if (this.listeners.size > 0) this.open();
    this.notify();
  }

  private open(): void {
    // region paused
    if (this.paused) return; // 在后台断开以后，回到前台才连
    // endregion paused
    let current = true; // 只认这一条连接，关掉以后迟到的不算
    const { runId, seq } = this.snapshot;
    const connection = this.connect(runId, seq, (event) => {
      if (current) this.receive(event);
    });
    this.connection = {
      close: () => {
        current = false;
        connection.close();
      },
    };
  }
  // endregion switch

  // region visible
  private timer: ReturnType<typeof setTimeout> | undefined;
  private paused = false; // 在后台满 5 分钟了

  /** 切到后台满 5 分钟就断开。回到前台，有面板在看就从断点接着收。 */
  setVisible(visible: boolean): void {
    clearTimeout(this.timer);
    if (!visible) {
      this.timer = setTimeout(() => {
        this.paused = true;
        this.close();
      }, 5 * 60_000);
      return;
    }
    this.paused = false;
    if (!this.connection && this.listeners.size > 0) this.open();
  }
  // endregion visible

  // region receive
  private receive(event: RunEvent): void {
    const { runId, seq, text } = this.snapshot;
    // 只收紧接着的一条。小的是补发过的；大的说明中间缺了，停在原处等补发
    if (event.seq !== seq + 1) return;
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
