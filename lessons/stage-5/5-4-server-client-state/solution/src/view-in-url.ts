import { useSyncExternalStore } from 'react';
import type { SessionFilter } from './view-preferences.ts';

// #region url
/** 地址里写着正在看什么。没有写，或者写错了，就是 null */
export interface ViewInUrl {
  session: string | null;
  filter: SessionFilter | null;
}

export function readView(search: string): ViewInUrl {
  const params = new URLSearchParams(search);
  const filter = params.get('filter');
  const known = filter === 'all' || filter === 'active' || filter === 'archived';
  return { session: params.get('session'), filter: known ? filter : null };
}

/** 只换 patch 里写到的几项，null 表示去掉这一项，其他参数原样保留 */
export function withView(search: string, patch: Partial<ViewInUrl>): string {
  const params = new URLSearchParams(search);
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) params.delete(name);
    else params.set(name, value);
  }
  return params.size > 0 ? `?${params}` : '';
}
// #endregion url

// #region use-url
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // 浏览器的前进后退会触发 popstate，自己调用 pushState 不会，所以另外通知
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

export function changeView(patch: Partial<ViewInUrl>, how: 'push' | 'replace') {
  const { pathname, search, hash } = window.location;
  const next = withView(search, patch);
  if (next === search) return;
  window.history[`${how}State`](null, '', pathname + next + hash);
  listeners.forEach((listener) => listener());
}

/** 地址本身就是状态，不再用 useState 存一份 */
export function useViewInUrl(): ViewInUrl {
  return readView(useSyncExternalStore(subscribe, () => window.location.search));
}
// #endregion use-url
