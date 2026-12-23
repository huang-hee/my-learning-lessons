import { useSyncExternalStore } from 'react';
import type { SessionFilter } from './view-preferences.ts';

// #region url
/** 地址里写着正在看什么。没有写，或者写错了，就是 null */
export interface ViewInUrl {
  session: string | null;
  filter: SessionFilter | null;
}

export function readView(search: string): ViewInUrl {
  void search;
  return { session: null, filter: null };
}

/** 只换 patch 里写到的几项，null 表示去掉这一项，其他参数原样保留 */
export function withView(search: string, patch: Partial<ViewInUrl>): string {
  void patch;
  return search;
}
// #endregion url

// #region use-url
// 还没有用到地址栏：正在看什么只记在内存里，刷新就没了
let view: ViewInUrl = { session: null, filter: null };
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) view = { session: null, filter: null };
  };
}

export function changeView(patch: Partial<ViewInUrl>, how: 'push' | 'replace') {
  void how;
  view = { ...view, ...patch };
  listeners.forEach((listener) => listener());
}

export function useViewInUrl(): ViewInUrl {
  return useSyncExternalStore(subscribe, () => view);
}
// #endregion use-url
