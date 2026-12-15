import { describe, expect, it, vi } from 'vitest';
import {
  createProgressStore,
  isStorageAvailable,
  parseProgress,
  PROGRESS_KEY,
} from '../theme/progress/store.ts';

class MemoryStorage implements Storage {
  readonly #items = new Map<string, string>();

  get length(): number {
    return this.#items.size;
  }

  clear(): void {
    this.#items.clear();
  }

  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.#items.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.#items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.#items.set(key, value);
  }
}

/** 模拟禁用存储的浏览器：读写都抛错 */
class ThrowingStorage extends MemoryStorage {
  override getItem(): string | null {
    throw new Error('SecurityError');
  }

  override setItem(): void {
    throw new Error('SecurityError');
  }
}

/** 模拟配额已满：读正常、写抛错 */
class FullStorage extends MemoryStorage {
  override setItem(): void {
    throw new Error('QuotaExceededError');
  }
}

const FIXED = new Date('2026-12-01T08:00:00.000Z');

function setup(initial?: string) {
  const storage = new MemoryStorage();
  if (initial !== undefined) storage.setItem(PROGRESS_KEY, initial);
  const events = new EventTarget();
  const store = createProgressStore(storage, { eventTarget: events, now: () => FIXED });
  return { storage, events, store };
}

function storageEvent(key: string | null): Event {
  return Object.assign(new Event('storage'), { key });
}

describe('parseProgress', () => {
  it.each([
    ['空值', null],
    ['损坏的 JSON', '{"version":1,'],
    ['未知版本', '{"version":2,"completed":{}}'],
    ['不是对象', '[1,2]'],
  ])('%s 按没有进度处理', (_name, raw) => {
    expect(parseProgress(raw)).toEqual({ version: 1, completed: {} });
  });

  it('只丢弃不合法的条目，保留其余进度', () => {
    const raw = JSON.stringify({
      version: 1,
      completed: { '1.7': '2026-01-01T00:00:00.000Z', '1.8': 123, '1.9': '', '3.9': 't' },
      lastVisited: '3.9',
    });
    expect(parseProgress(raw)).toEqual({
      version: 1,
      completed: { '1.7': '2026-01-01T00:00:00.000Z', '3.9': 't' },
      lastVisited: '3.9',
    });
  });

  it('completed 不是对象时清空完成记录，保留合法的 lastVisited', () => {
    expect(parseProgress('{"version":1,"completed":[],"lastVisited":"1.7"}')).toEqual({
      version: 1,
      completed: {},
      lastVisited: '1.7',
    });
  });

  it('lastVisited 不合法时只丢掉它', () => {
    expect(parseProgress('{"version":1,"completed":{"1.7":"t"},"lastVisited":7}')).toEqual({
      version: 1,
      completed: { '1.7': 't' },
    });
  });

  it('解析合法数据', () => {
    const raw = JSON.stringify({ version: 1, completed: { '1.7': 't' }, lastVisited: '1.7' });
    expect(parseProgress(raw)).toEqual({
      version: 1,
      completed: { '1.7': 't' },
      lastVisited: '1.7',
    });
  });
});

describe('createProgressStore', () => {
  it('没有数据时返回空进度', () => {
    const { store } = setup();
    expect(store.available).toBe(true);
    expect(store.getSnapshot()).toEqual({ completed: {}, lastVisited: undefined, available: true });
  });

  it('损坏数据和未知版本不抛错，按没有进度处理', () => {
    expect(setup('not json').store.getSnapshot().completed).toEqual({});
    expect(setup('{"version":9,"completed":{"1.7":"t"}}').store.getSnapshot().completed).toEqual(
      {},
    );
  });

  it('损坏数据上标记完成会覆盖成合法结构', () => {
    const { store, storage } = setup('not json');
    expect(store.markComplete('1.7')).toBe(true);
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? '')).toEqual({
      version: 1,
      completed: { '1.7': FIXED.toISOString() },
    });
  });

  it('标记完成、取消完成、记录最近访问', () => {
    const { store, storage } = setup();
    expect(store.markComplete('1.7')).toBe(true);
    expect(store.markComplete('2.19')).toBe(true);
    expect(store.visit('2.19')).toBe(true);
    expect(store.unmark('1.7')).toBe(true);

    expect(store.getSnapshot()).toEqual({
      completed: { '2.19': FIXED.toISOString() },
      lastVisited: '2.19',
      available: true,
    });
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? '')).toEqual({
      version: 1,
      completed: { '2.19': FIXED.toISOString() },
      lastVisited: '2.19',
    });
  });

  it('连续点击以最后一次为准', () => {
    const { store } = setup();
    store.markComplete('1.7');
    store.unmark('1.7');
    store.markComplete('1.7');
    store.unmark('1.7');
    expect(store.getSnapshot().completed).toEqual({});
    store.markComplete('1.7');
    expect(store.getSnapshot().completed).toEqual({ '1.7': FIXED.toISOString() });
  });

  it('重复标记保留第一次的完成时间，取消不存在的编号不报错', () => {
    const storage = new MemoryStorage();
    let time = FIXED;
    const store = createProgressStore(storage, { eventTarget: null, now: () => time });
    store.markComplete('1.7');
    time = new Date('2026-12-02T00:00:00.000Z');
    store.markComplete('1.7');
    expect(store.getSnapshot().completed['1.7']).toBe(FIXED.toISOString());
    expect(store.unmark('9.9')).toBe(true);
  });

  it('数据不变时快照引用不变，变化后换新引用', () => {
    const { store } = setup('{"version":1,"completed":{"1.7":"t"}}');
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    expect(store.getSnapshot().completed).toBe(first.completed);

    store.markComplete('1.7');
    expect(store.getSnapshot()).toBe(first);

    store.markComplete('2.19');
    const second = store.getSnapshot();
    expect(second).not.toBe(first);
    expect(store.getSnapshot()).toBe(second);
    expect(Object.isFrozen(second.completed)).toBe(true);
  });

  it('写入后通知订阅者，取消订阅后不再通知', () => {
    const { store } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.markComplete('1.7');
    store.visit('1.7');
    store.visit('1.7');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    store.unmark('1.7');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('跨标签页：只响应本键的 storage 事件', () => {
    const { store, storage, events } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const before = store.getSnapshot();

    // 另一个标签页直接写入同一份存储
    storage.setItem(PROGRESS_KEY, '{"version":1,"completed":{"3.9":"t"}}');
    events.dispatchEvent(storageEvent('other-key'));
    expect(listener).not.toHaveBeenCalled();

    events.dispatchEvent(storageEvent(PROGRESS_KEY));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot().completed).toEqual({ '3.9': 't' });

    // clear() 会把本键一起清掉
    storage.clear();
    events.dispatchEvent(storageEvent(null));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().completed).toEqual({});

    unsubscribe();
    events.dispatchEvent(storageEvent(PROGRESS_KEY));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('没有注入事件目标时默认监听 globalThis.window', () => {
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);
    try {
      const store = createProgressStore(new MemoryStorage());
      const listener = vi.fn();
      store.subscribe(listener);
      fakeWindow.dispatchEvent(storageEvent(PROGRESS_KEY));
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('服务端快照为空进度且引用稳定', () => {
    const { store } = setup('{"version":1,"completed":{"1.7":"t"},"lastVisited":"1.7"}');
    const server = store.getServerSnapshot();
    expect(server).toEqual({ completed: {}, lastVisited: undefined, available: true });
    expect(store.getServerSnapshot()).toBe(server);
  });
});

describe('本地存储不可用', () => {
  it.each([
    ['存储为 null', null],
    ['读写都抛错', new ThrowingStorage()],
    ['写入抛错', new FullStorage()],
  ])('%s：available 为 false，操作返回 false 且不抛错', (_name, storage) => {
    expect(isStorageAvailable(storage)).toBe(false);
    const store = createProgressStore(storage, { eventTarget: null });
    expect(store.available).toBe(false);
    expect(store.markComplete('1.7')).toBe(false);
    expect(store.unmark('1.7')).toBe(false);
    expect(store.visit('1.7')).toBe(false);
    const snapshot = store.getSnapshot();
    expect(snapshot).toEqual({ completed: {}, lastVisited: undefined, available: false });
    expect(store.getSnapshot()).toBe(snapshot);
  });

  it('Node 环境下默认参数取不到 window，按不可用处理', () => {
    const store = createProgressStore();
    expect(store.available).toBe(false);
    expect(store.markComplete('1.7')).toBe(false);
  });
});
