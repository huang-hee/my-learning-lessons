import type { AccountId } from './session-api.ts';

export type SessionFilter = 'all' | 'active' | 'archived';

export function preferenceKey(account: AccountId) {
  return `lesson-5.4:view:${account}`;
}

// #region preferences
export function loadFilter(account: AccountId): SessionFilter {
  void account;
  return 'all';
}

export function saveFilter(account: AccountId, filter: SessionFilter) {
  void account;
  void filter;
}
// #endregion preferences
