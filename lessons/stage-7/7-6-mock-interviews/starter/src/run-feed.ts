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
  private readonly listeners: (() => void)[] = [];
  private runId: string;
  private events: RunEvent[] = [];
  private connection: Connection | undefined;

  constructor(connect: Connect, runId: string) {
    this.connect = connect;
    this.runId = runId;
  }

  getSnapshot = (): Snapshot => {
    return {
      runId: this.runId,
      seq: this.events.at(-1)?.seq ?? 0,
      text: this.events.map((event) => event.text).join(''),
      done: this.events.at(-1)?.last ?? false,
    };
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.push(listener);
    if (!this.connection) this.open();
    return () => {
      this.listeners.splice(this.listeners.indexOf(listener), 1);
      this.connection?.close();
      this.connection = undefined;
    };
  };

  /** 换成看另一次运行。 */
  select(runId: string): void {
    this.runId = runId;
    this.events = [];
    this.open();
    this.notify();
  }

  private open(): void {
    this.connection = this.connect(this.runId, 0, (event) => {
      this.events.push(event);
      this.notify();
    });
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}
