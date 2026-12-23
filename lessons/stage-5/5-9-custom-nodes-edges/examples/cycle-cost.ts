// 查环要走多少步。每层两个节点，都接到下一层的两个节点，路的条数每层翻一倍
import { readDocument } from '../solution/src/document.ts';
import { validateConnection } from '../solution/src/rules.ts';
import { createStep, toFlowEdge, type FlowEdge } from '../solution/src/workflow.ts';

function layered(layers: number, width: number) {
  const nodes = Array.from({ length: layers * width }, (_, index) =>
    createStep(`n${index}`, 'region', { x: 0, y: 0 }),
  );
  const edges: FlowEdge[] = [];
  for (let layer = 0; layer < layers - 1; layer++)
    for (let from = 0; from < width; from++)
      for (let to = 0; to < Math.min(width, 3); to++)
        edges.push(
          toFlowEdge(`e${edges.length}`, {
            source: `n${layer * width + from}`,
            sourceHandle: 'decision',
            target: `n${(layer + 1) * width + ((from + to) % width)}`,
            targetHandle: 'previous',
          }),
        );
  return { nodes, edges };
}

// #region walk
/** 从 start 走遍下游，返回一共取出多少次节点 */
function walk(start: string, downstream: Map<string, string[]>, remember: boolean): number {
  const visited = new Set<string>();
  const pending = [start];
  let steps = 0;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    steps++;
    if (visited.has(node)) continue;
    if (remember) visited.add(node);
    pending.push(...(downstream.get(node) ?? []));
  }
  return steps;
}
// #endregion walk

for (const layers of [5, 10, 20]) {
  const { edges } = layered(layers, 2);
  const downstream = Map.groupBy(edges, (edge) => edge.source);
  const next = new Map([...downstream].map(([id, out]) => [id, out.map((edge) => edge.target)]));
  console.log(
    `${layers} 层：记下走过的节点，走 ${walk('n0', next, true)} 步；不记，走 ${walk('n0', next, false)} 步`,
  );
}

const { nodes, edges } = layered(100, 10);
const candidate = {
  source: 'n999',
  sourceHandle: 'decision',
  target: 'n0',
  targetHandle: 'previous',
};
const text = JSON.stringify({
  version: 2,
  nodes: nodes.map(({ id, position, data }) => ({ id, position, ...data })),
  edges,
});
const time = (run: () => unknown) => {
  const samples = Array.from({ length: 9 }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).toSorted((a, b) => a - b);
  return samples[4]!.toFixed(1);
};
console.log(
  `${nodes.length} 个节点、${edges.length} 条连线：检查一条 ${time(() => validateConnection(candidate, nodes, edges))} ms，导入整份文件 ${time(() => readDocument(text))} ms`,
);
