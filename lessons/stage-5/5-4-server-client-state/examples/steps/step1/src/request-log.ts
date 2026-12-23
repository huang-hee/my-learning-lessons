import { UnknownResultError } from './session-api.ts';
import type { AccountId, SessionApi } from './session-api.ts';

export interface LogEntry {
  id: number;
  label: string;
  result: '等待中' | '完成' | '失败' | '没有响应' | '已取消';
}

/** 包一层数据源，记下每次请求，页面底部的「请求记录」用它 */
export function withRequestLog(source: SessionApi) {
  let entries: readonly LogEntry[] = [];
  let lastId = 0;
  const listeners = new Set<() => void>();

  function update(next: readonly LogEntry[]) {
    entries = next;
    listeners.forEach((listener) => listener());
  }

  async function record<T>(label: string, request: Promise<T>, signal?: AbortSignal): Promise<T> {
    const id = ++lastId;
    const finish = (result: LogEntry['result']) =>
      update(entries.map((entry) => (entry.id === id ? { ...entry, result } : entry)));
    update([{ id, label, result: '等待中' as const }, ...entries].slice(0, 12));
    try {
      const response = await request;
      finish('完成');
      return response;
    } catch (error) {
      if (signal?.aborted) finish('已取消');
      else finish(error instanceof UnknownResultError ? '没有响应' : '失败');
      throw error;
    }
  }

  const api: SessionApi = {
    list: (account: AccountId, signal) =>
      record(`读列表 ${account}`, source.list(account, signal), signal),
    detail: (account, id, signal) =>
      record(`读详情 ${account}/${id}`, source.detail(account, id, signal), signal),
    setArchived: (account, request) =>
      record(
        `${request.archived ? '归档' : '恢复'} ${account}/${request.id}`,
        source.setArchived(account, request),
      ),
  };
  return {
    api,
    getEntries: () => entries,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type RequestLog = ReturnType<typeof withRequestLog>;
