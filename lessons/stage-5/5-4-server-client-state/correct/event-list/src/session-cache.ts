import { UnknownResultError } from './session-api.ts';
import type { AccountId, ListSnapshot, SessionApi } from './session-api.ts';
import type { RowStatus, SessionsModel } from './sessions-model.ts';

type View = Pick<SessionsModel, 'snapshot' | 'rows' | 'refreshing' | 'readError' | 'status'>;

interface Write {
  id: string;
  target: boolean;
  step: RowStatus | 'done';
  /** 超时之后，从第几次读取开始才能用来判断结果 */
  judgeFrom: number;
}

/** 不保存「待确认」和「失败」两张表，只保存一串写入，每次从头推出页面内容 */
export function createSessionCache(api: SessionApi, account: AccountId) {
  let snapshot: ListSnapshot | null = null;
  let writes: Write[] = [];
  let reads = 0;
  let finishedRead = 0;
  let readError = false;
  let view = derive();
  const listeners = new Set<() => void>();

  function derive(): View {
    const status = new Map<string, RowStatus>();
    const targets = new Map<string, boolean>();
    for (const { id, target, step } of writes) {
      status.delete(id);
      targets.delete(id);
      if (step === 'done') continue;
      status.set(id, step);
      if (step !== 'failed') targets.set(id, target);
    }
    const rows = (snapshot?.rows ?? []).map((row) => ({
      ...row,
      archived: targets.get(row.id) ?? row.archived,
    }));
    return { snapshot, rows, refreshing: finishedRead < reads, readError, status };
  }

  function publish() {
    view = derive();
    for (const listener of listeners) listener();
  }

  function accept(next: ListSnapshot) {
    if (!snapshot || next.revision >= snapshot.revision) snapshot = next;
  }

  async function refresh() {
    const read = ++reads;
    readError = false;
    publish();
    const response = await api.list(account).catch(() => null);
    if (response) accept(response);
    for (const write of writes) {
      const waiting = write.step === 'checking' || write.step === 'unknown';
      if (!waiting || read < write.judgeFrom) continue;
      const row = snapshot?.rows.find((item) => item.id === write.id);
      if (!response) write.step = 'unknown';
      else write.step = row?.archived === write.target ? 'done' : 'failed';
    }
    if (read === reads) {
      finishedRead = read;
      readError = response === null;
    }
    publish();
  }

  async function setArchived(id: string, archived: boolean) {
    const last = writes.findLast((item) => item.id === id);
    if (last && last.step !== 'done' && last.step !== 'failed') return;
    const write: Write = { id, target: archived, step: 'sending', judgeFrom: Infinity };
    writes = [...writes.filter((item) => item.id !== id), write];
    publish();
    try {
      accept(await api.setArchived(account, { id, archived }));
      write.step = 'done';
    } catch (error) {
      if (error instanceof UnknownResultError) {
        write.step = 'checking';
        write.judgeFrom = reads + 1;
        return refresh();
      }
      write.step = 'failed';
    }
    publish();
  }

  return {
    getView: () => view,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    ensure() {
      if (reads === 0) void refresh();
    },
    setArchived,
  };
}

export type SessionCache = ReturnType<typeof createSessionCache>;
