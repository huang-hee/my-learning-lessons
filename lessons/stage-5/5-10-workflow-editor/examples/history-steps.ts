// 一次拖动、一串方向键，历史各怎么变。
// 运行：node lessons/stage-5/5-10-workflow-editor/examples/history-steps.ts
import { emptyHistory, record, undo, type History } from '../solution/src/history.ts';
import { createStep, type Graph } from '../solution/src/workflow.ts';

let graph: Graph = { nodes: [createStep('policy-1', 'policy', { x: 0, y: 0 })], edges: [] };
let history: History = emptyHistory;

const xOf = ({ nodes }: Graph) => nodes[0]!.position.x;

function show(what: string) {
  const past = `[${history.past.map(xOf).join(', ')}]`;
  const start = history.dragStart ? xOf(history.dragStart) : '无';
  console.log(`${what}\tx=${xOf(graph)}\tpast=${past}\tdragStart=${start}`);
}

// #region move
/** 画布每报一次位置，就走一遍 */
function move(x: number, dragging?: boolean, key?: string) {
  const nodes = graph.nodes.map((node) => ({
    ...node,
    position: { x, y: 0 },
    ...(dragging === undefined ? {} : { dragging }),
  }));
  const next = { nodes, edges: graph.edges };
  history = record(history, graph, next, key);
  graph = next;
}
// #endregion move

// #region drag
for (const x of [10, 20, 30]) {
  move(x, true);
  show('拖动途中');
}
move(30, false);
show('松手');
// #endregion drag

// #region keys
for (const x of [40, 50, 60]) {
  move(x, undefined, 'move policy-1');
  show('按方向键');
}
// #endregion keys

const step = undo(history, graph)!;
({ graph, history } = step);
show('撤销一次');
