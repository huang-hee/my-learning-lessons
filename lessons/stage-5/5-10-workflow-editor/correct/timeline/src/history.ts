import type { FlowEdge, FlowNode, Graph } from './workflow.ts';

/** graphs 是到过的全部状态，index 是现在在第几个。撤销和重做只挪下标 */
export type History = {
  graphs: readonly Graph[];
  index: number;
  dragStart?: Graph | undefined;
  last?: { key: string; at: number } | undefined;
};

export const emptyHistory: History = { graphs: [], index: 0 };
export const canUndo = ({ index }: History) => index > 0;
export const canRedo = ({ graphs, index }: History) => index < graphs.length - 1;

function sameNode(a: FlowNode, b: FlowNode | undefined): boolean {
  return (
    a === b ||
    (a.id === b?.id &&
      a.data === b.data &&
      a.position.x === b.position.x &&
      a.position.y === b.position.y)
  );
}

function sameEdge(a: FlowEdge, b: FlowEdge | undefined): boolean {
  return (
    a === b ||
    (a.id === b?.id &&
      a.source === b.source &&
      a.sourceHandle === b.sourceHandle &&
      a.target === b.target &&
      a.targetHandle === b.targetHandle)
  );
}

/** 两张图要存进文件的内容是不是一样。选中、拖动、尺寸不算 */
export function sameContent(a: Graph, b: Graph): boolean {
  return (
    a.nodes.length === b.nodes.length &&
    a.edges.length === b.edges.length &&
    a.nodes.every((node, index) => sameNode(node, b.nodes[index])) &&
    a.edges.every((edge, index) => sameEdge(edge, b.edges[index]))
  );
}

export function record(history: History, before: Graph, after: Graph, key?: string): History {
  if (after.nodes.some((node) => node.dragging))
    return { ...history, dragStart: history.dragStart ?? before };

  const { graphs, index, last, dragStart } = history;
  const start = dragStart ?? before;
  if (sameContent(start, after)) return dragStart ? { graphs, index } : history;

  const at = performance.now();
  const next = key === undefined || dragStart ? undefined : { key, at };
  const merging = next !== undefined && next.key === last?.key && at - last.at < 1500;
  // 编辑前的那一格换成现在的 start：选中和尺寸可能已经变了
  const done = [...graphs.slice(0, index), start];
  const kept = merging ? graphs.slice(0, index) : done;
  return { graphs: [...kept, after], index: kept.length, last: next };
}

export type Step = { graph: Graph; history: History };

function goTo(history: History, index: number): Step | undefined {
  const graph = history.graphs[index];
  if (!graph || history.dragStart) return undefined;
  return { graph, history: { graphs: history.graphs, index } };
}

/** 现在的图已经在 graphs 里，用不到第二个参数 */
type Move = (history: History, now: Graph) => Step | undefined;
export const undo: Move = (history) => goTo(history, history.index - 1);
export const redo: Move = (history) => goTo(history, history.index + 1);
