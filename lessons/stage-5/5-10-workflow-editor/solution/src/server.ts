// 冒充服务端，让一台电脑上的两个标签页能演示「两个人改同一张图」。
// 真实项目里这两个函数是两个请求。练习里不用改这个文件。
import type { DocumentNode, FlowDocument } from './document.ts';
import type { Endpoints } from './workflow.ts';

const PREFIX = 'mll:5.10:server:';
/** 保存要花的时间，毫秒 */
export const LATENCY = 300;

/** 服务端给每次保存编一个号。它数的是「存过几次」，和文件格式的 version 是两回事 */
export type Stored = { revision: number; text: string };

// #region sample
const node = (id: string, kind: string, x: number, y: number, params: DocumentNode['params']) => ({
  id,
  kind,
  position: { x, y },
  params,
});
const link = (id: string, from: string, to: string): Endpoints & { id: string } => {
  const [source = '', sourceHandle = ''] = from.split('.');
  const [target = '', targetHandle = ''] = to.split('.');
  return { id, source, sourceHandle, target, targetHandle };
};

const sample: FlowDocument = {
  version: 2,
  nodes: [
    node('policy', 'policy', 0, 60, { documentId: 'expense-policy' }),
    node('region', 'region', 580, 0, { region: '全国' }),
    node('amount', 'amount', 290, 290, { limit: 650 }),
    node('branch', 'branch', 580, 290, {
      field: 'result',
      cases: [
        { id: 'c1', label: '超出上限' },
        { id: 'c2', label: '未超上限' },
      ],
    }),
    node('over', 'draft', 870, 60, { title: '超标说明' }),
    node('normal', 'draft', 870, 370, { title: '报销通知' }),
  ],
  edges: [
    link('link-1', 'policy.citation', 'region.citation'),
    link('link-2', 'policy.citation', 'amount.citation'),
    link('link-3', 'amount.decision', 'branch.value'),
    link('link-4', 'branch.case:c1', 'over.decision'),
    link('link-5', 'branch.case:c2', 'normal.decision'),
    link('link-6', 'region.decision', 'over.material'),
    link('link-7', 'region.decision', 'normal.material'),
  ],
};
// #endregion sample

function read(id: string): Stored {
  const text = localStorage.getItem(PREFIX + id);
  return text === null
    ? { revision: 1, text: JSON.stringify(sample) }
    : (JSON.parse(text) as Stored);
}

/** GET /flows/:id */
export function loadFlow(id: string): Promise<Stored> {
  return Promise.resolve(read(id));
}

// #region save-flow
export type SaveResult = { ok: true; revision: number } | { ok: false; revision: number };

/**
 * PUT /flows/:id。base 是这份内容从哪一版改来的。
 * 服务端现在的版本不是 base，说明中间有人保存过：什么都不写，把现在的版本号告诉对方
 */
export async function saveFlow(id: string, text: string, base: number): Promise<SaveResult> {
  await new Promise((resolve) => setTimeout(resolve, LATENCY));
  const { revision } = read(id);
  if (revision !== base) return { ok: false, revision };
  const stored: Stored = { revision: revision + 1, text };
  localStorage.setItem(PREFIX + id, JSON.stringify(stored));
  return { ok: true, revision: stored.revision };
}
// #endregion save-flow
