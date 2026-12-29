// 1000 个步骤的图，编辑 1000 次，历史里各存了多少东西。
// 运行：node lessons/stage-5/5-10-workflow-editor/examples/history-cost.ts
import { createStep, type FlowNode } from '../solution/src/workflow.ts';

const NODES = 1000;
const EDITS = 1000;

const start = Array.from({ length: NODES }, (_, index) =>
  createStep(`region-${index}`, 'region', { x: index * 10, y: 0 }),
);

/** 第 edit 次编辑：把一个步骤往下挪 10 */
function moveOne(nodes: readonly FlowNode[], edit: number): FlowNode[] {
  return nodes.map((node, index) =>
    index === edit % NODES
      ? { ...node, position: { x: node.position.x, y: node.position.y + 10 } }
      : node,
  );
}

// #region compare
/** 每次编辑以后存一份，save 决定怎么存 */
function run(save: (nodes: FlowNode[]) => FlowNode[]) {
  const snapshots: FlowNode[][] = [];
  let nodes: FlowNode[] = start;
  for (let edit = 0; edit < EDITS; edit++) {
    snapshots.push(save(nodes));
    nodes = moveOne(nodes, edit);
  }
  return new Set(snapshots.flat()).size;
}

const shared = run((nodes) => nodes);
const copied = run((nodes) => structuredClone(nodes));
// #endregion compare

console.log(`${NODES} 个步骤，编辑 ${EDITS} 次`);
console.log(`直接存数组：历史里一共 ${shared} 个不同的节点对象`);
console.log(`每次深拷贝：历史里一共 ${copied} 个不同的节点对象`);
