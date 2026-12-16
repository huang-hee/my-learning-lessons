// 按 exhaustive-deps 的提示把 load 加进依赖：调用方传内联函数时，每次渲染都会重新请求
import { useEffect, useState } from 'react';
import type { Loader, RequestState } from '../../solution/src/useLatestRequest.ts';

// region hook
export function useLatestRequest<T>(key: string, load: Loader<T>): RequestState<T> {
  const [settled, setSettled] = useState<{ key: string; data: T } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    load(key, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ key, data });
      },
      () => {},
    );
    return () => controller.abort();
  }, [key, load]);

  return { data: settled?.data, loading: settled?.key !== key, error: undefined };
}
// endregion hook
