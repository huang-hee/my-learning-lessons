// 同一张图，按最长的路和最短的路分列，结果不一样。
// 运行：node lessons/stage-5/5-10-workflow-editor/examples/columns.ts
import { columnsOf } from '../solution/src/layout.ts';
import { createStep, toFlowEdge, type FlowEdge, type StepKind } from '../solution/src/workflow.ts';

const kinds: Record<string, StepKind> = {
  policy: 'policy',
  amount: 'amount',
  branch: 'branch',
  region: 'region',
  over: 'draft',
};
const nodes = Object.entries(kinds).map(([id, kind]) => createStep(id, kind, { x: 0, y: 0 }));

// #region edges
const link = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  toFlowEdge(`${source}-${target}`, { source, sourceHandle, target, targetHandle });
const edges: FlowEdge[] = [
  link('policy', 'citation', 'region', 'citation'),
  link('policy', 'citation', 'amount', 'citation'),
  link('amount', 'decision', 'branch', 'value'),
  link('branch', 'case:c1', 'over', 'decision'),
  link('region', 'decision', 'over', 'material'),
];
// #endregion edges

console.log('按最长的路');
for (const [index, column] of columnsOf(nodes, edges).entries())
  console.log(`  第 ${index + 1} 列：${column.map(({ id }) => id).join('、')}`);

// #region shortest
/** 从起点一圈一圈往外走，第一次走到就定下列号 */
function shortest(): string[][] {
  const seen = new Set(['policy']);
  const columns = [['policy']];
  for (let column = columns[0]; column?.length; column = columns.at(-1)) {
    const next = edges
      .filter(({ source, target }) => column.includes(source) && !seen.has(target))
      .map(({ target }) => target);
    for (const id of next) seen.add(id);
    columns.push([...new Set(next)]);
  }
  return columns.slice(0, -1);
}
// #endregion shortest

console.log('按最短的路');
for (const [index, column] of shortest().entries())
  console.log(`  第 ${index + 1} 列：${column.join('、')}`);
