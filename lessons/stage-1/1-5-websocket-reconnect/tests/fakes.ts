import type { Clock, SocketLike } from '../solution/src/socket.ts';

/** 假时钟：advance 时按到期顺序执行定时器，不等真实时间。 */
export class FakeClock implements Clock {
  /** 当前的假时间（毫秒） */
  time = 0;
  #timers = new Map<number, { at: number; callback: () => void }>();
  #nextId = 1;

  setTimeout(callback: () => void, ms: number): number {
    const id = this.#nextId++;
    this.#timers.set(id, { at: this.time + Math.max(0, ms), callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  now(): number {
    return this.time;
  }

  /** 还没执行、也没被清掉的定时器个数 */
  get pending(): number {
    return this.#timers.size;
  }

  advance(ms: number): void {
    const end = this.time + ms;
    while (true) {
      let next: [number, { at: number; callback: () => void }] | undefined;
      for (const entry of this.#timers) {
        if (entry[1].at <= end && (next === undefined || entry[1].at < next[1].at)) next = entry;
      }
      if (next === undefined) break;
      this.#timers.delete(next[0]);
      this.time = next[1].at;
      next[1].callback();
    }
    this.time = end;
  }
}

/** 假连接：测试脚本决定它什么时候打开、收到什么、什么时候断开。 */
export class FakeSocket implements SocketLike {
  readyState = 0;
  readonly sent: string[] = [];
  /** 被测代码调用 close() 的次数 */
  closeCalls = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  /** SocketLike 里没有它；被测代码设置了的话也照样调用 */
  onerror: ((event: Event) => void) | null = null;

  readonly url: string;
  /** 被创建时假时钟的时间 */
  readonly createdAt: number;

  constructor(url: string, createdAt: number) {
    this.url = url;
    this.createdAt = createdAt;
  }

  send(data: string): void {
    if (this.readyState !== 1)
      throw new Error(`连接不在 OPEN 状态（readyState=${this.readyState}）时调用了 send`);
    this.sent.push(data);
  }

  /** 被测代码主动关闭：只记下来，close 事件要等测试调用 finishClose() 才发出 */
  close(): void {
    this.closeCalls += 1;
    if (this.readyState < 2) this.readyState = 2;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  receive(data: string): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  /** 连接意外断开（或者没连上）：先 error 再 close，和浏览器一样 */
  drop(): void {
    this.readyState = 3;
    this.onerror?.(new Event('error'));
    this.onclose?.(new CloseEvent('close', { code: 1006, reason: '', wasClean: false }));
  }

  /** 关闭握手完成，发出迟到的 close 事件 */
  finishClose(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close', { code: 1000, reason: '', wasClean: true }));
  }
}
