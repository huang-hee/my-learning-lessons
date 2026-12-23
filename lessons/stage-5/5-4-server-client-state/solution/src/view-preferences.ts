import type { AccountId } from './session-api.ts';

export type SessionFilter = 'all' | 'active' | 'archived';

export function preferenceKey(account: AccountId) {
  return `workbench:preference:${account}/sessions/filter`;
}

// #region preferences
export function loadFilter(account: AccountId): SessionFilter {
  try {
    const raw = localStorage.getItem(preferenceKey(account));
    if (raw !== null) {
      const value: unknown = JSON.parse(raw);
      if (value === 'all' || value === 'active' || value === 'archived') return value;
    }
  } catch {
    // 存储不可用或数据损坏时仍可使用会话列表。
  }
  return 'all';
}

export function saveFilter(account: AccountId, filter: SessionFilter) {
  try {
    localStorage.setItem(preferenceKey(account), JSON.stringify(filter));
  } catch {
    // 写入可能失败，筛选仍由当前页面的 React 状态驱动。
  }
}
// #endregion preferences
