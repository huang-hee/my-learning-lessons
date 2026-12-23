import { useEffect, useEffectEvent, useState } from 'react';

export type RequestKey = readonly (string | number)[];
export type Fetcher<T> = () => Promise<T>;

export interface RequestState<T> {
  data: T | undefined;
  error: unknown;
  fetching: boolean;
}

// #region entry
/** 键要能当 Map 的键用，所以转成字符串 */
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
  void keepTime;
  function subscribe(hash: string, listener: () => void) {
    void hash;
    void listener;
    return () => {};
  }

  const getState = (hash: string): RequestState<unknown> => {
    void hash;
    return { data: undefined, error: null, fetching: false };
  };
  // #endregion store

  // #region request
  void staleTime;
  function ensure(hash: string, fetcher: Fetcher<unknown>) {
    void hash;
    void fetcher;
  }
  // #endregion request

  // #region invalidate
  function invalidate(prefix: RequestKey) {
    void prefix;
  }

  function clear() {}
  // #endregion invalidate

  return { subscribe, getState, ensure, invalidate, clear };
}

export type RequestCache = ReturnType<typeof createRequestCache>;

// #region use-request
// 还没有用到 cache：每个组件自己请求一次，数据放在自己的状态里
export function useRequest<T>(
  cache: RequestCache,
  key: RequestKey,
  fetcher: Fetcher<T>,
): RequestState<T> {
  void cache;
  const hash = hashKey(key);
  const [state, setState] = useState<RequestState<T>>({
    data: undefined,
    error: null,
    fetching: true,
  });
  const load = useEffectEvent(() => {
    fetcher().then(
      (data) => setState({ data, error: null, fetching: false }),
      (error: unknown) => setState({ data: undefined, error, fetching: false }),
    );
  });
  useEffect(() => load(), [hash]);
  return state;
}
// #endregion use-request
