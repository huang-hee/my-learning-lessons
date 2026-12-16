import { useEffect, useState } from 'react';

// region types
export interface RequestState<T> {
  /** 最近一次完成的请求拿到的数据；还没有完成过时为 undefined */
  data: T | undefined;
  /** 当前 key 的请求还没完成 */
  loading: boolean;
  /** 当前 key 的请求失败时的错误 */
  error: unknown;
}

/** 加载函数：拿 key 去请求，收到 signal 的 abort 时应当尽快放弃 */
export type Loader<T> = (key: string, signal: AbortSignal) => Promise<T>;

interface Settled<T> {
  key: string;
  data?: T;
  error?: unknown;
}
// endregion types

// region hook
/** 按 key 加载数据；key 变了就发新请求，只认最后一次的结果 */
export function useLatestRequest<T>(key: string, load: Loader<T>): RequestState<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    load(key, controller.signal).then(
      (data) => setSettled({ key, data }),
      (error: unknown) => setSettled({ key, error }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 起始代码留着的问题，课文用 examples/lint-hooks.mjs 看这条提示
  }, [key]);

  const current = settled?.key === key ? settled : null;
  return {
    // 新 key 的结果回来之前，先显示上一次的数据，界面不闪空
    data: settled?.data,
    loading: current === null,
    error: current?.error,
  };
}
// endregion hook
