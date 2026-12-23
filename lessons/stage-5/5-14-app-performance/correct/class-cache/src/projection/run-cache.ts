import type { AgentEvent } from './events.ts';
import { createRunStore, type RunStore } from './run-store.ts';

export type Connect = (
  runId: string,
  afterSeq: number,
  onEvents: (events: readonly AgentEvent[]) => void,
) => () => void;

/** 每份记下最后用到的次序，清理时挑次序最小的 */
class Entry {
  readonly runId: string;
  readonly store: RunStore;
  readonly viewers = new Set<symbol>();
  usedAt = 0;
  stop: (() => void) | null = null;

  constructor(runId: string) {
    this.runId = runId;
    this.store = createRunStore(runId);
  }
}

class Cache {
  #entries: Entry[] = [];
  #clock = 0;
  readonly #connect: Connect;
  readonly #limit: number;

  constructor(connect: Connect, limit: number) {
    this.#connect = connect;
    this.#limit = limit;
  }

  #touch(runId: string): Entry {
    let entry = this.#entries.find((item) => item.runId === runId);
    if (!entry) {
      entry = new Entry(runId);
      this.#entries = [...this.#entries, entry];
    }
    entry.usedAt = this.#clock += 1;
    return entry;
  }

  get = (runId: string): RunStore => this.#touch(runId).store;

  size = (): number => this.#entries.length;

  retain = (runId: string): (() => void) => {
    const entry = this.#touch(runId);
    const viewer = Symbol(runId);
    entry.viewers.add(viewer);
    if (!entry.stop) {
      const { lastSeq } = entry.store.getSnapshot().run;
      entry.stop = this.#connect(runId, lastSeq, (events) => entry.store.push(events));
    }
    return () => {
      if (!entry.viewers.delete(viewer) || entry.viewers.size > 0) return;
      entry.stop?.();
      entry.stop = null;
      entry.store.flush();
      const idle = this.#entries
        .filter((item) => item.viewers.size === 0)
        .sort((left, right) => right.usedAt - left.usedAt);
      const extra = new Set(idle.slice(this.#limit));
      this.#entries = this.#entries.filter((item) => !extra.has(item));
    };
  };
}

export type RunCache = Pick<Cache, 'get' | 'retain' | 'size'>;

export function createRunCache(connect: Connect, limit: number): RunCache {
  return new Cache(connect, limit);
}
