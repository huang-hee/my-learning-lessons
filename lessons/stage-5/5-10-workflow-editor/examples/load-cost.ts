// 打开一张大图时检查连线，两种做法各要多久。
// 运行：node lessons/stage-5/5-10-workflow-editor/examples/load-cost.ts
import { findRejection, validateConnection, type Link } from '../solution/src/rules.ts';
import { createStep, toFlowEdge } from '../solution/src/workflow.ts';

const COUNT = 2000;
const nodes = Array.from({ length: COUNT }, (_, index) =>
  createStep(`region-${index}`, 'region', { x: index * 300, y: 0 }),
);
// 一条链，从最后一段开始写进文件
const edges: Link[] = Array.from({ length: COUNT - 1 }, (_, index) => {
  const from = COUNT - 2 - index;
  return toFlowEdge(`link-${index}`, {
    source: `region-${from}`,
    sourceHandle: 'citation',
    target: `region-${from + 1}`,
    targetHandle: 'citation',
  });
});

function time(name: string, run: () => boolean) {
  const start = performance.now();
  const fine = run();
  const spent = (performance.now() - start).toFixed(0);
  console.log(`${name}：${fine ? '全部合格' : '有不合格的'}，${spent} ms`);
}

console.log(`${COUNT} 个步骤，${edges.length} 条连线`);
// #region compare
time('逐条检查', () => {
  const accepted: Link[] = [];
  for (const edge of edges) {
    if (validateConnection(edge, nodes, accepted)) return false;
    accepted.push(edge);
  }
  return true;
});
time('整批检查', () => findRejection(nodes, edges) === null);
// #endregion compare
