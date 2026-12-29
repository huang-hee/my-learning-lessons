import type { DocumentNode, FlowDocument } from '../shared/document.ts';
import type { Endpoints } from '../shared/workflow.ts';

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

/** 5.10 的那张差旅流程 */
export const sample: FlowDocument = {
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
