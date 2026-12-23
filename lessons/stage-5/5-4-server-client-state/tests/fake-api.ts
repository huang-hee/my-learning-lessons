import type {
  AccountId,
  ArchiveRequest,
  ListSnapshot,
  Session,
  SessionApi,
  SessionDetail,
} from '../solution/src/session-api.ts';

export const reviewerRows: Session[] = [
  { id: '01', title: '差旅住宿上限核对', detail: '每晚 650 元', archived: false },
  { id: '02', title: '成都差旅通知草稿', detail: '报销附件', archived: false },
  { id: '03', title: '差旅制度原文留档', detail: '第 2 版', archived: true },
];
export const coordinatorRows: Session[] = [
  { id: '01', title: '区域走访安排', detail: '走访需求', archived: false },
  { id: '02', title: '跨部门出行说明', detail: '协调问题', archived: false },
];

type Kind = 'list' | 'detail' | 'write';

export interface Call {
  kind: Kind;
  account: AccountId;
  id?: string;
  request?: ArchiveRequest;
  /** 按数据源当时的数据正常回应 */
  respond: (value?: unknown) => void;
  fail: (error: Error) => void;
  /** 页面通过 signal 取消了这次请求 */
  cancelled: boolean;
}

/** 可以按住某次请求、由用例决定何时回应的数据源。没有按住的请求 10 毫秒后正常回应 */
export function createFakeApi() {
  const calls: Call[] = [];
  const holding: Record<Kind, number> = { list: 0, detail: 0, write: 0 };
  const lists: Record<AccountId, ListSnapshot> = {
    reviewer: { revision: 0, rows: reviewerRows },
    coordinator: { revision: 0, rows: coordinatorRows },
  };

  function execute(account: AccountId, { id, archived }: ArchiveRequest) {
    const { revision, rows } = lists[account];
    lists[account] = {
      revision: revision + 1,
      rows: rows.map((row) => (row.id === id ? { ...row, archived } : row)),
    };
    return lists[account];
  }

  function send<T>(
    call: Omit<Call, 'respond' | 'fail' | 'cancelled'>,
    read: () => T,
    signal?: AbortSignal,
  ) {
    return new Promise<T>((resolve, reject) => {
      const respond = (value?: unknown) => resolve((value as T | undefined) ?? read());
      const sent: Call = { ...call, respond, fail: reject, cancelled: false };
      calls.push(sent);
      signal?.addEventListener('abort', () => {
        sent.cancelled = true;
        reject(signal.reason as Error);
      });
      if (holding[call.kind] > 0) holding[call.kind] -= 1;
      else setTimeout(() => respond(), 10);
    });
  }

  const api: SessionApi = {
    list(account, signal) {
      const response = lists[account];
      return send({ kind: 'list', account }, () => response, signal);
    },
    detail(account, id, signal) {
      const row = lists[account].rows.find((item) => item.id === id);
      const response: SessionDetail = {
        id,
        title: row?.title ?? '',
        archived: row?.archived ?? false,
        messages: [`${account} 的消息 ${id}`],
      };
      return send({ kind: 'detail', account, id }, () => response, signal);
    },
    setArchived(account, request) {
      const id = request.id;
      return send({ kind: 'write', account, id, request }, () => execute(account, request));
    },
  };
  return {
    api,
    calls,
    lists,
    execute,
    /** 按住接下来的几次同类请求 */
    hold(kind: Kind, times = 1) {
      holding[kind] = times;
    },
    of: (kind: Kind, account?: AccountId) =>
      calls.filter((call) => call.kind === kind && (!account || call.account === account)),
    last: (kind: Kind) => calls.filter((call) => call.kind === kind).at(-1)!,
  };
}

export type FakeApi = ReturnType<typeof createFakeApi>;
