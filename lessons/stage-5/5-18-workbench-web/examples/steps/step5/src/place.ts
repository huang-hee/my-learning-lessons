import { useCallback, useEffect, useState } from 'react';

// #region place
/** 地址里写着的位置：哪个会话、哪一次核对、回放到第几步。别人拿到链接也该看到的才放进来 */
export type Place = { sessionId: string | null; runId: string | null; step: number | null };

export function readPlace(search: string): Place {
  const params = new URLSearchParams(search);
  const step = params.get('step');
  return {
    sessionId: params.get('session'),
    runId: params.get('run'),
    step: step !== null && /^\d{1,6}$/.test(step) ? Number(step) : null,
  };
}

export function placeUrl({ sessionId, runId, step }: Place): string {
  const params = new URLSearchParams();
  if (sessionId !== null) params.set('session', sessionId);
  if (runId !== null) params.set('run', runId);
  if (step !== null) params.set('step', String(step));
  return `?${params}`;
}
// #endregion place

// #region use-place
export function usePlace() {
  const [place, setPlace] = useState(() => readPlace(location.search));
  useEffect(() => {
    const onPop = () => setPlace(readPlace(location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** 换会话、换记录留一条浏览记录，能按后退回来；拖动回放只改地址，不然要后退几十次 */
  const go = useCallback((next: Place, how: 'push' | 'replace') => {
    history[how === 'push' ? 'pushState' : 'replaceState'](null, '', placeUrl(next));
    setPlace(next);
  }, []);
  return [place, go] as const;
}
// #endregion use-place
