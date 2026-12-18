import type { AccountId, ListSnapshot, ResponseMode, Session, SessionApi } from './session-api.ts';

interface CacheState {
  confirmed: ListSnapshot | null;
  refreshing: boolean;
  readError: boolean;
  pending: ReadonlyMap<string, boolean>;
  writeErrors: ReadonlySet<string>;
}

// #region visible-rows
export function getVisibleRows(state: CacheState): readonly Session[] {
  return state.confirmed?.rows ?? [];
}
// #endregion visible-rows

export function createSessionCache(api: SessionApi, account: AccountId) {
  let state: CacheState = {
    confirmed: null,
    refreshing: false,
    readError: false,
    pending: new Map(),
    writeErrors: new Set(),
  };
  const listeners = new Set<() => void>();

  function update(patch: Partial<CacheState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  // #region read-list
  async function refresh(mode: ResponseMode) {
    update({ refreshing: true, readError: false });
    try {
      update({ confirmed: await api.list(account, mode) });
    } catch {
      update({ confirmed: null, readError: true });
    } finally {
      update({ refreshing: false });
    }
  }
  // #endregion read-list

  // #region write-list
  async function setArchived(id: string, archived: boolean, mode: ResponseMode) {
    try {
      update({ confirmed: await api.setArchived(account, id, archived, mode) });
    } catch {
      update({ writeErrors: new Set([id]) });
    }
  }
  // #endregion write-list

  return {
    getSnapshot: () => state,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    // #region ensure
    ensure() {
      if (!state.refreshing) void refresh('normal');
    },
    // #endregion ensure
    setArchived,
  };
}

export type SessionCache = ReturnType<typeof createSessionCache>;
