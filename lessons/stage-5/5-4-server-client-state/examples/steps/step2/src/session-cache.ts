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
  return (state.confirmed?.rows ?? []).map((row) => {
    const archived = state.pending.get(row.id);
    return archived === undefined ? row : { ...row, archived };
  });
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
  let latestRead = 0;

  function newest(response: ListSnapshot): ListSnapshot {
    const confirmed = state.confirmed;
    return confirmed && confirmed.revision > response.revision ? confirmed : response;
  }

  async function refresh(mode: ResponseMode) {
    const requestId = ++latestRead;
    update({ refreshing: true, readError: false });
    try {
      const response = await api.list(account, mode);
      update({ confirmed: newest(response) });
    } catch {
      if (requestId === latestRead) update({ readError: true });
    } finally {
      if (requestId === latestRead) update({ refreshing: false });
    }
  }
  // #endregion read-list

  // #region write-list
  async function setArchived(id: string, archived: boolean, mode: ResponseMode) {
    if (state.pending.has(id)) return;

    const pending = new Map(state.pending).set(id, archived);
    const writeErrors = new Set(state.writeErrors);
    writeErrors.delete(id);
    update({ pending, writeErrors });

    let response: ListSnapshot | null = null;
    try {
      response = await api.setArchived(account, id, archived, mode);
    } catch {
      // 没有新快照。结算时移除这一项，显示当前已确认的数据。
    }

    const remaining = new Map(state.pending);
    remaining.delete(id);
    const errors = new Set(state.writeErrors);
    if (!response) errors.add(id);
    update({
      confirmed: response ? newest(response) : state.confirmed,
      pending: remaining,
      writeErrors: errors,
    });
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
      if (!state.confirmed && !state.refreshing) void refresh('normal');
    },
    // #endregion ensure
    setArchived,
  };
}

export type SessionCache = ReturnType<typeof createSessionCache>;
