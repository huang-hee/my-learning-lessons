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

export interface ListSnapshot {
  revision: number;
  rows: readonly Session[];
}

export type ResponseMode = 'normal' | 'slow' | 'fail';

export interface SessionApi {
  list(account: AccountId, mode: ResponseMode): Promise<ListSnapshot>;
  setArchived(
    account: AccountId,
    sessionId: string,
    archived: boolean,
    mode: ResponseMode,
  ): Promise<ListSnapshot>;
}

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

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createSessionApi(): SessionApi {
  const lists: Record<AccountId, ListSnapshot> = {
    reviewer: { revision: 0, rows: seed.reviewer.map((row) => ({ ...row })) },
    coordinator: { revision: 0, rows: seed.coordinator.map((row) => ({ ...row })) },
  };

  function snapshot(account: AccountId): ListSnapshot {
    const list = lists[account];
    return { revision: list.revision, rows: list.rows.map((row) => ({ ...row })) };
  }

  return {
    async list(account, mode) {
      // 刻意在等待前取快照，用于回放旧读取晚到的场景。
      const response = snapshot(account);
      await wait(mode === 'slow' ? 2600 : 300);
      if (mode === 'fail') throw new Error('列表请求失败');
      return response;
    },
    async setArchived(account, sessionId, archived, mode) {
      await wait(mode === 'normal' ? 450 : 2300);
      if (mode === 'fail') throw new Error('归档请求失败');
      const { revision, rows } = lists[account];
      if (!rows.some((row) => row.id === sessionId)) throw new Error('会话不存在');
      lists[account] = {
        revision: revision + 1,
        rows: rows.map((row) => (row.id === sessionId ? { ...row, archived } : row)),
      };
      return snapshot(account);
    },
  };
}
