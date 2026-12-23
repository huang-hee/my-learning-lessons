// #region imports
import { UnknownResultError } from './session-api.ts';
import type { AccountId, ListSnapshot, SessionApi } from './session-api.ts';
import { newest } from './sessions-model.ts';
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
/** 把待确认的目标状态叠加到已确认的快照上。快照本身不改 */
function toView(state: CacheState): View {
  const { confirmed, pending, failed, refreshing, readError } = state;
  const rows = (confirmed?.rows ?? []).map((row) => {
    const write = pending.get(row.id);
    return write ? { ...row, archived: write.archived } : row;
  });
  const status = new Map<string, RowStatus>();
  for (const id of failed) status.set(id, 'failed');
  for (const [id, write] of pending) status.set(id, write.status);
  return { snapshot: confirmed, rows, refreshing, readError, status };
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
  /** 改一行的待确认记录：write 是 null 表示这次写入有结果了 */
  function mark(id: string, write: PendingWrite | null, failed = false) {
    const pending = new Map(state.pending);
    const failures = new Set(state.failed);
    if (write) pending.set(id, write);
    else pending.delete(id);
    if (failed) failures.add(id);
    else failures.delete(id);
    update({ pending, failed: failures });
  }

  /** 超时以后的那次读取回来了：读到了就用列表判断写入有没有生效，没读到就仍然不知道 */
  function reconcile(id: string, write: PendingWrite, readOk: boolean) {
    // 这次写入可能已经由另一次读取判断过，同一行又开始了新的写入
    if (state.pending.get(id)?.run !== write.run) return;
    if (!readOk) return mark(id, { ...write, status: 'unknown' });
    const row = state.confirmed?.rows.find((item) => item.id === id);
    mark(id, null, row?.archived !== write.archived);
  }
  // #endregion settle

  // #region refresh
  let latestRead = 0;

  async function refresh() {
    const requestId = ++latestRead;
    // 只有写入超时之后才开始的读取，才能说明那次写入的结果
    const unsure = [...state.pending].filter(([, write]) => write.status !== 'sending');
    update({ refreshing: true, readError: false });
    try {
      const response = await api.list(account);
      update({ confirmed: newest(state.confirmed, response) });
      for (const [id, write] of unsure) reconcile(id, write, true);
    } catch {
      for (const [id, write] of unsure) reconcile(id, write, false);
      if (requestId === latestRead) update({ readError: true });
    } finally {
      if (requestId === latestRead) update({ refreshing: false });
    }
  }
  // #endregion refresh

  // #region set-archived
  let latestWrite = 0;

  async function setArchived(id: string, archived: boolean) {
    if (state.pending.has(id)) return;
    const run = ++latestWrite;
    mark(id, { run, archived, status: 'sending' });
    try {
      const response = await api.setArchived(account, { id, archived });
      update({ confirmed: newest(state.confirmed, response) });
      mark(id, null);
    } catch (error) {
      if (error instanceof UnknownResultError) {
        // 可能已经执行了：保留目标状态，重新读取列表再决定
        mark(id, { run, archived, status: 'checking' });
        await refresh();
      } else {
        mark(id, null, true);
      }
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
      if (!state.confirmed && !state.refreshing) void refresh();
    },
    // #endregion ensure
    setArchived,
  };
}

export type SessionCache = ReturnType<typeof createSessionCache>;
