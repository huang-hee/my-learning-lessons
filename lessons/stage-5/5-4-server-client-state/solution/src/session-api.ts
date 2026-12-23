export const accounts = [
  { id: 'reviewer', name: '林晓', role: '差旅复核' },
  { id: 'coordinator', name: '周宁', role: '行政协调' },
] as const;

export type AccountId = (typeof accounts)[number]['id'];

export interface Session {
  id: string;
  title: string;
  detail: string;
  archived: boolean;
}

/** 整个列表的快照。数据源每执行一次写入，revision 加 1 */
export interface ListSnapshot {
  revision: number;
  rows: readonly Session[];
}

export interface SessionDetail {
  id: string;
  title: string;
  archived: boolean;
  messages: readonly string[];
}

export interface ArchiveRequest {
  id: string;
  archived: boolean;
  /** 幂等键：同一次操作重试时传同一个，数据源只执行一次 */
  key?: string;
}

/** 请求发出去了，但是没有等到响应：可能已经执行，也可能没有 */
export class UnknownResultError extends Error {}

export interface SessionApi {
  list(account: AccountId, signal?: AbortSignal): Promise<ListSnapshot>;
  detail(account: AccountId, id: string, signal?: AbortSignal): Promise<SessionDetail>;
  setArchived(account: AccountId, request: ArchiveRequest): Promise<ListSnapshot>;
}

export type ReadMode = 'normal' | 'slow' | 'fail';
export type WriteMode = 'normal' | 'slow' | 'fail' | 'lost' | 'dropped';

const seed: Record<AccountId, Session[]> = {
  reviewer: [
    {
      id: '01',
      title: '差旅住宿上限核对',
      detail: '差旅制度 travel/expense-policy · 第 2 版 · 每晚 650 元',
      archived: false,
    },
    { id: '02', title: '成都差旅通知草稿', detail: '核对报销附件要求', archived: false },
    { id: '03', title: '差旅制度原文留档', detail: '已核对第 2 版', archived: true },
  ],
  coordinator: [
    { id: '01', title: '区域走访安排', detail: '汇总下月各区域走访需求', archived: false },
    { id: '02', title: '跨部门出行说明', detail: '整理行政协调问题', archived: false },
  ],
};

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    });
  });
}

/** 教学数据源：数据在内存里，可以指定下一次请求怎样回应 */
export function createSessionApi() {
  const modes: { read: ReadMode; write: WriteMode } = { read: 'normal', write: 'normal' };
  const lists = structuredClone({
    reviewer: { revision: 0, rows: seed.reviewer },
    coordinator: { revision: 0, rows: seed.coordinator },
  });
  const attempted = new Set<string>();
  const executed = new Set<string>();

  function execute(account: AccountId, { id, archived, key }: ArchiveRequest) {
    // 见过的幂等键不再执行，直接把现在的列表还回去
    if (key !== undefined && executed.has(key)) return;
    const list = lists[account];
    const row = list.rows.find((item) => item.id === id);
    if (!row) throw new Error('会话不存在');
    row.archived = archived;
    list.revision += 1;
    if (key !== undefined) executed.add(key);
  }

  const api: SessionApi = {
    async list(account, signal) {
      // 故意在等待之前取快照，这样能看到旧的读取晚到
      const response = structuredClone(lists[account]);
      const mode = modes.read;
      await wait(mode === 'slow' ? 2600 : 300, signal);
      if (mode === 'fail') throw new Error('列表请求失败');
      return response;
    },
    async detail(account, id, signal) {
      const mode = modes.read;
      await wait(mode === 'slow' ? 2600 : 300, signal);
      if (mode === 'fail') throw new Error('详情请求失败');
      const row = lists[account].rows.find((item) => item.id === id);
      if (!row) throw new Error('会话不存在');
      const { title, archived, detail } = row;
      return { id, title, archived, messages: [`请核对：${detail}`, '已经核对完，结论见草稿。'] };
    },
    async setArchived(account, request) {
      // 用同一个幂等键重试时，这次正常回应
      const retried = request.key !== undefined && attempted.has(request.key);
      const mode = retried ? 'normal' : modes.write;
      if (request.key !== undefined) attempted.add(request.key);
      await wait(mode === 'normal' ? 450 : mode === 'lost' || mode === 'dropped' ? 1200 : 2300);
      if (mode === 'fail') throw new Error('数据源拒绝了这次操作');
      if (mode === 'dropped') throw new UnknownResultError('等待响应超时');
      execute(account, request);
      if (mode === 'lost') throw new UnknownResultError('等待响应超时');
      return structuredClone(lists[account]);
    },
  };
  return { ...api, modes };
}
