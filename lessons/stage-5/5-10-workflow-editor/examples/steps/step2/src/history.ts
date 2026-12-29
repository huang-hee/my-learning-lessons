import type { FlowEdge, FlowNode, Graph } from './workflow.ts';

export type History = {
  /** 每一步编辑之前的图，最近的在最后 */
  past: readonly Graph[];
  /** 撤销掉的图，下一次重做的在最前 */
  future: readonly Graph[];
  /** 正在拖动时，拖动开始之前的图 */
  dragStart?: Graph | undefined;
  /** 最近一步能不能继续合并：什么操作，什么时候 */
  last?: { key: string; at: number } | undefined;
};

export const emptyHistory: History = { past: [], future: [] };
export const canUndo = ({ past }: History) => past.length > 0;
export const canRedo = ({ future }: History) => future.length > 0;

// #region limits
const LIMIT = 100;
/** 同一种操作隔多久以内算同一步，毫秒。按住方向键时，系统要等一会儿才开始连发，要比那段等待长 */
const MERGE_WITHIN = 1000;
// #endregion limits

// #region same-content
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
// #endregion same-content

// #region record
/**
 * 图从 before 变成了 after，历史该怎么变。
 * key 说明这是什么操作、改的是谁，相同的 key 挨得近就并进上一步。不给 key 就总是单独一步
 */
export function record(history: History, before: Graph, after: Graph, key?: string): History {
  // 拖动途中只记住从哪里开始
  if (after.nodes.some((node) => node.dragging))
    return history.dragStart ? history : { ...history, dragStart: before };

  const { past, future, last, dragStart } = history;
  const start = dragStart ?? before;
  if (sameContent(start, after)) return dragStart ? { past, future } : history;

  const at = Date.now();
  // 拖动已经以松手为界，不再和别的合并
  const next = key === undefined || dragStart ? undefined : { key, at };
  if (next && last && last.key === key && at - last.at <= MERGE_WITHIN)
    return { past, future, last: next };
  return { past: [...past, start].slice(-LIMIT), future: [], last: next };
}
// #endregion record

export type Step = { graph: Graph; history: History };

// #region undo
/** 没有可以撤销的，或者正在拖动，返回 undefined */
export function undo({ past, future, dragStart }: History, now: Graph): Step | undefined {
  const graph = past.at(-1);
  if (!graph || dragStart) return undefined;
  return { graph, history: { past: past.slice(0, -1), future: [now, ...future] } };
}

export function redo({ past, future, dragStart }: History, now: Graph): Step | undefined {
  const [graph, ...rest] = future;
  if (!graph || dragStart) return undefined;
  return { graph, history: { past: [...past, now], future: rest } };
}
// #endregion undo
