import { useCallback, useEffect, useEffectEvent, useSyncExternalStore } from 'react';

export type RequestKey = readonly (string | number)[];
export type Fetcher<T> = () => Promise<T>;

export interface RequestState<T> {
  data: T | undefined;
  error: unknown;
  fetching: boolean;
}

// #region entry
interface Entry {
  state: RequestState<unknown>;
  /** 数据什么时候拿到的；0 表示没有数据，或者已经被标成过期 */
  updatedAt: number;
  /** 第几次请求：响应回来时不是最新一次，就丢掉 */
  run: number;
  fetcher: Fetcher<unknown> | null;
  listeners: Set<() => void>;
  removeTimer: ReturnType<typeof setTimeout> | undefined;
}

const emptyState: RequestState<never> = { data: undefined, error: null, fetching: false };

/** 键要能当 Map 的键用，所以转成字符串。['detail', 'a'] 和 ['detail', 'b'] 是两份数据 */
export const hashKey = (key: RequestKey): string => JSON.stringify(key);
// #endregion entry

export interface RequestCacheOptions {
  /** 拿到数据后多久算过期 */
  staleTime?: number;
  /** 没有组件使用以后，数据再留多久 */
  keepTime?: number;
}

export function createRequestCache({
  staleTime = 0,
  keepTime = 300_000,
}: RequestCacheOptions = {}) {
  // #region store
  const entries = new Map<string, Entry>();

  function entryOf(hash: string): Entry {
    let entry = entries.get(hash);
    if (!entry) {
      entry = {
        state: emptyState,
        updatedAt: 0,
        run: 0,
        fetcher: null,
        listeners: new Set(),
        removeTimer: undefined,
      };
      entries.set(hash, entry);
    }
    return entry;
  }

  function update(entry: Entry, patch: Partial<RequestState<unknown>>) {
    entry.state = { ...entry.state, ...patch };
    entry.listeners.forEach((listener) => listener());
  }

  function subscribe(hash: string, listener: () => void) {
    const entry = entryOf(hash);
    clearTimeout(entry.removeTimer);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size > 0) return;
      entry.removeTimer = setTimeout(() => entries.delete(hash), keepTime);
    };
  }

  const getState = (hash: string): RequestState<unknown> => entries.get(hash)?.state ?? emptyState;
  // #endregion store

  // #region request
  async function start(entry: Entry) {
    if (!entry.fetcher) return;
    const run = ++entry.run;
    update(entry, { fetching: true });
    try {
      const data = await entry.fetcher();
      if (run !== entry.run) return;
      entry.updatedAt = Date.now();
      update(entry, { data, error: null, fetching: false });
    } catch (error) {
      // 旧数据留着，只记下这次没有成功
      if (run === entry.run) update(entry, { error, fetching: false });
    }
  }

  /** 有组件要用这份数据：没有数据或者过期了才请求，正在请求就等它 */
  function ensure(hash: string, fetcher: Fetcher<unknown>) {
    const entry = entryOf(hash);
    entry.fetcher = fetcher;
    if (entry.state.fetching) return;
    const fresh = entry.updatedAt > 0 && Date.now() - entry.updatedAt < staleTime;
    if (!fresh) void start(entry);
  }
  // #endregion request

  // #region invalidate
  /** 让键以 prefix 开头的数据过期。正在用的立即重新请求，没人用的等下次用到再请求 */
  function invalidate(prefix: RequestKey) {
    const opening = hashKey(prefix).slice(0, -1);
    for (const [hash, entry] of entries) {
      if (!hash.startsWith(`${opening},`) && hash !== `${opening}]`) continue;
      entry.updatedAt = 0;
      // 还没回来的响应可能是失效之前读到的，不要了
      entry.run += 1;
      if (entry.listeners.size > 0) void start(entry);
      else if (entry.state.fetching) update(entry, { fetching: false });
    }
  }

  /** 退出登录时用：数据全部丢掉，还没回来的响应也不再写入 */
  function clear() {
    for (const [hash, entry] of entries) {
      entry.run += 1;
      entry.updatedAt = 0;
      update(entry, emptyState);
      clearTimeout(entry.removeTimer);
      if (entry.listeners.size === 0) entries.delete(hash);
    }
  }
  // #endregion invalidate

  return { subscribe, getState, ensure, invalidate, clear };
}

export type RequestCache = ReturnType<typeof createRequestCache>;

// #region use-request
export function useRequest<T>(
  cache: RequestCache,
  key: RequestKey,
  fetcher: Fetcher<T>,
): RequestState<T> {
  const hash = hashKey(key);
  const subscribe = useCallback(
    (listener: () => void) => cache.subscribe(hash, listener),
    [cache, hash],
  );
  const state = useSyncExternalStore(subscribe, () => cache.getState(hash));

  // fetcher 每次渲染都是新函数，不能让它触发请求
  const ensure = useEffectEvent(() => cache.ensure(hash, fetcher));
  useEffect(() => ensure(), [cache, hash]);

  return state as RequestState<T>;
}
// #endregion use-request
