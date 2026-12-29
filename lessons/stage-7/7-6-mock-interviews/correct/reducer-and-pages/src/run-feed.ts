import type { Connect, Connection, RunEvent, Snapshot } from './types.ts';
export type { Connect, Connection, RunEvent, Snapshot } from './types.ts';

const blank = (runId: string): Snapshot => Object.freeze({ runId, seq: 0, text: '', done: false });

/** 每次运行各留一份进度，换回来时接着往下收；离开的面板过一会儿才断开，马上又装上就不用重连。 */
export class RunFeed {
  #connect: Connect;
  #listeners: (() => void)[] = [];
  #runs = new Map<string, Snapshot>();
  #runId: string;
  #link: { runId: string; connection: Connection } | undefined;

  constructor(connect: Connect, runId: string) {
    this.#connect = connect;
    this.#runId = runId;
    this.#runs.set(runId, blank(runId));
  }

  getSnapshot = (): Snapshot => this.#runs.get(this.#runId) ?? blank(this.#runId);

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners = [...this.#listeners, listener];
    this.#sync();
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const index = this.#listeners.indexOf(listener);
      this.#listeners = this.#listeners.filter((_, at) => at !== index);
      setTimeout(() => {
        this.#sync();
      }, 0);
    };
  };

  select(runId: string): void {
    this.#runId = runId;
    if (!this.#runs.has(runId)) this.#runs.set(runId, blank(runId));
    this.#sync();
    this.#emit();
  }

  /** 让连接和「有没有人看、在看哪一次」对上。 */
  #sync(): void {
    const wanted = this.#listeners.length > 0 ? this.#runId : undefined;
    if (this.#link?.runId === wanted) return;
    this.#link?.connection.close();
    this.#link = undefined;
    if (wanted === undefined) return;
    const after = this.getSnapshot().seq;
    this.#link = {
      runId: wanted,
      connection: this.#connect(wanted, after, (event) => {
        this.#apply(wanted, event);
      }),
    };
  }

  #apply(runId: string, event: RunEvent): void {
    const now = this.#runs.get(runId) ?? blank(runId);
    if (event.seq !== now.seq + 1) return; // 补发过的、跳着来的都不要
    this.#runs.set(
      runId,
      Object.freeze({ runId, seq: event.seq, text: now.text + event.text, done: !!event.last }),
    );
    if (runId === this.#runId) this.#emit();
  }

  #emit(): void {
    this.#listeners.forEach((listener) => {
      listener();
    });
  }
}
