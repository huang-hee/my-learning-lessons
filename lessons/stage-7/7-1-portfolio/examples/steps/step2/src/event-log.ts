export interface RunEvent {
  seq: number;
  text: string;
}

type Listener = (event: RunEvent) => void;

/** 一次运行的事件，按序号存在内存里，只留最近 capacity 条 */
export class EventLog {
  readonly #capacity: number;
  readonly #listeners = new Set<Listener>();
  #events: RunEvent[] = [];
  #lastSeq = 0;

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  append(text: string): RunEvent {
    const event = { seq: ++this.#lastSeq, text };
    this.#events.push(event);
    if (this.#events.length > this.#capacity) this.#events.shift();
    for (const listener of this.#listeners) listener(event);
    return event;
  }

  /** 序号大于 after 的事件；中间有事件已经被清掉时返回 undefined */
  readAfter(after: number): RunEvent[] | undefined {
    const firstKept = this.#lastSeq - this.#events.length + 1;
    if (after + 1 < firstKept) return undefined;
    return this.#events.filter((event) => event.seq > after);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get subscribers(): number {
    return this.#listeners.size;
  }
}
