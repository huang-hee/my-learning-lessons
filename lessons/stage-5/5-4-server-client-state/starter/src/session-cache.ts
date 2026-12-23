// #region imports
import type { AccountId, ListSnapshot, SessionApi } from './session-api.ts';
import type { RowStatus, SessionsModel } from './sessions-model.ts';
// #endregion imports

interface PendingWrite {
  /** 第几次写入。同一行前后两次写入靠它区分 */
  run: number;
  archived: boolean;
  status: Exclude<RowStatus, 'failed'>;
}

interface CacheState {
  confirmed: ListSnapshot | null;
  refreshing: boolean;
  readError: boolean;
  /** 还没有确定结果的写入，按会话记录 */
  pending: ReadonlyMap<string, PendingWrite>;
  failed: ReadonlySet<string>;
}

type View = Pick<SessionsModel, 'snapshot' | 'rows' | 'refreshing' | 'readError' | 'status'>;

// #region to-view
/** 还没有叠加待确认的目标状态 */
function toView(state: CacheState): View {
  const { confirmed, failed, refreshing, readError } = state;
  const status = new Map<string, RowStatus>();
  for (const id of failed) status.set(id, 'failed');
  return { snapshot: confirmed, rows: confirmed?.rows ?? [], refreshing, readError, status };
}
// #endregion to-view

export function createSessionCache(api: SessionApi, account: AccountId) {
  let state: CacheState = {
    confirmed: null,
    refreshing: false,
    readError: false,
    pending: new Map(),
    failed: new Set(),
  };
  let view = toView(state);
  const listeners = new Set<() => void>();

  function update(patch: Partial<CacheState>) {
    state = { ...state, ...patch };
    view = toView(state);
    listeners.forEach((listener) => listener());
  }

  // #region settle
  // #endregion settle

  // #region refresh
  async function refresh() {
    update({ refreshing: true, readError: false });
    try {
      update({ confirmed: await api.list(account) });
    } catch {
      update({ confirmed: null, readError: true });
    } finally {
      update({ refreshing: false });
    }
  }
  // #endregion refresh

  // #region set-archived
  async function setArchived(id: string, archived: boolean) {
    try {
      update({ confirmed: await api.setArchived(account, { id, archived }), failed: new Set() });
    } catch {
      // 不管什么错误，都当成没有生效
      update({ failed: new Set([id]) });
    }
  }
  // #endregion set-archived

  return {
    getView: () => view,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    // #region ensure
    ensure() {
      if (!state.refreshing) void refresh();
    },
    // #endregion ensure
    setArchived,
  };
}

export type SessionCache = ReturnType<typeof createSessionCache>;
