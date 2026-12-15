/** 进度在本地存储里的键；全站只有本模块读写它 */
export const PROGRESS_KEY = 'mll:progress:v1';
const PROBE_KEY = 'mll:progress:probe';

export interface ProgressData {
  version: 1;
  /** 课程编号 → 完成时间（ISO 8601） */
  completed: Record<string, string>;
  lastVisited?: string;
}

export interface ProgressSnapshot {
  readonly completed: Readonly<Record<string, string>>;
  readonly lastVisited: string | undefined;
  /** 放进快照而不是只挂在 store 上，是为了让服务端渲染和首帧取到同一个值，避免 hydration 不一致 */
  readonly available: boolean;
}

export interface ProgressStore {
  getSnapshot: () => ProgressSnapshot;
  getServerSnapshot: () => ProgressSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** 返回 false 表示本地存储不可用或写入失败，调用方据此提示「当前浏览器无法保存进度」 */
  markComplete: (id: string) => boolean;
  unmark: (id: string) => boolean;
  visit: (id: string) => boolean;
  readonly available: boolean;
}

export interface ProgressStoreOptions {
  /** 监听跨标签页 storage 事件的目标，默认取 window；测试或服务端可注入或传 null */
  eventTarget?: EventTarget | null;
  /** 完成时间的来源，便于测试固定时间 */
  now?: () => Date;
}

const EMPTY_COMPLETED: Readonly<Record<string, string>> = Object.freeze({});

// 服务端无法判断本地存储是否可用，按可用渲染：绝大多数浏览器首帧后不会再变
const SERVER_SNAPSHOT: ProgressSnapshot = Object.freeze({
  completed: EMPTY_COMPLETED,
  lastVisited: undefined,
  available: true,
});

const UNAVAILABLE_SNAPSHOT: ProgressSnapshot = Object.freeze({
  completed: EMPTY_COMPLETED,
  lastVisited: undefined,
  available: false,
});

const EMPTY_DATA: ProgressData = { version: 1, completed: {} };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 解析失败、结构不对、版本不认识都按没有进度处理，不抛错 */
export function parseProgress(raw: string | null): ProgressData {
  if (raw === null) return EMPTY_DATA;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_DATA;
  }
  // 整体解析失败或版本不认识按没有进度处理；版本对时只丢掉不合法的条目，保留其余进度
  if (!isRecord(data) || data.version !== 1) return EMPTY_DATA;
  const entries = isRecord(data.completed)
    ? Object.entries(data.completed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
      )
    : [];
  const { lastVisited } = data;
  return {
    version: 1,
    completed: Object.fromEntries(entries),
    ...(typeof lastVisited === 'string' && lastVisited !== '' ? { lastVisited } : {}),
  };
}

/** 浏览器禁用存储时访问 localStorage 本身就可能抛错，所以默认值也要在 try 里取 */
function defaultStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function defaultEventTarget(): EventTarget | null {
  return typeof window === 'undefined' ? null : window;
}

/** 只读到对象不算可用：Safari 隐私模式等场景下读得到、写入才抛错 */
export function isStorageAvailable(storage: Storage | null | undefined): storage is Storage {
  if (!storage) return false;
  try {
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createProgressStore(
  storage: Storage | null = defaultStorage(),
  options: ProgressStoreOptions = {},
): ProgressStore {
  const { now = () => new Date() } = options;
  const eventTarget =
    options.eventTarget === undefined ? defaultEventTarget() : options.eventTarget;
  const available = isStorageAvailable(storage);
  const listeners = new Set<() => void>();

  let cachedRaw: string | null = null;
  let cachedSnapshot: ProgressSnapshot = Object.freeze({
    completed: EMPTY_COMPLETED,
    lastVisited: undefined,
    available: true,
  });

  const readRaw = (): string | null => {
    try {
      return storage?.getItem(PROGRESS_KEY) ?? null;
    } catch {
      return null;
    }
  };

  // 按原始字符串缓存：内容不变时返回同一个快照对象，满足 useSyncExternalStore 的要求
  const getSnapshot = (): ProgressSnapshot => {
    if (!available) return UNAVAILABLE_SNAPSHOT;
    const raw = readRaw();
    if (raw === cachedRaw) return cachedSnapshot;
    const data = parseProgress(raw);
    cachedRaw = raw;
    cachedSnapshot = Object.freeze({
      completed: Object.freeze({ ...data.completed }),
      lastVisited: data.lastVisited,
      available: true,
    });
    return cachedSnapshot;
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  // 每次都从存储读最新值再改，连续点击或其他标签页刚写入时都以最后一次操作为准
  const update = (change: (data: ProgressData) => ProgressData | undefined): boolean => {
    if (!storage || !available) return false;
    const next = change(parseProgress(readRaw()));
    if (next === undefined) return true;
    try {
      storage.setItem(PROGRESS_KEY, JSON.stringify(next));
    } catch {
      return false;
    }
    notify();
    return true;
  };

  const markComplete = (id: string) =>
    update((data) =>
      Object.hasOwn(data.completed, id)
        ? undefined
        : { ...data, completed: { ...data.completed, [id]: now().toISOString() } },
    );

  const unmark = (id: string) =>
    update((data) => {
      if (!Object.hasOwn(data.completed, id)) return undefined;
      const completed = Object.fromEntries(
        Object.entries(data.completed).filter(([key]) => key !== id),
      );
      return { ...data, completed };
    });

  const visit = (id: string) =>
    update((data) => (data.lastVisited === id ? undefined : { ...data, lastVisited: id }));

  // key 为 null 表示另一个标签页调用了 clear()，本键也被清掉了
  const onStorage = (event: Event) => {
    const key = 'key' in event ? event.key : undefined;
    if (key === PROGRESS_KEY || key === null) notify();
  };

  const subscribe = (listener: () => void) => {
    if (listeners.size === 0) eventTarget?.addEventListener('storage', onStorage);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) eventTarget?.removeEventListener('storage', onStorage);
    };
  };

  return {
    getSnapshot,
    getServerSnapshot: () => SERVER_SNAPSHOT,
    subscribe,
    markComplete,
    unmark,
    visit,
    available,
  };
}
