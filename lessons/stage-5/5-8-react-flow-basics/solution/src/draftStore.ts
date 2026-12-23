import {
  addEdge,
  type Edge,
  type Node,
  type NodeChangeset,
  type OnBeforeDelete,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import { initialEdges, initialNodes, initialViewport, spoken } from './initialFlow.ts';
import { createStore } from './store.ts';

export type Graph = { nodes: Node[]; edges: Edge[] };
export type Snapshot = Graph & { viewport: Viewport };

export type DraftState = Graph & {
  viewport: Viewport;
  placing: boolean;
  snapshot: Snapshot | undefined;
  status: string;
  /** 每一步编辑之前的图，最近的在最后 */
  past: Graph[];
  /** 撤销掉的图，下一次重做的在最前 */
  future: Graph[];
  /** 上一步编辑是方向键移动：接着按方向键不再另记一步 */
  movingByKeys: boolean;

  onNodesChange: OnNodesChange<Node>;
  onEdgesChange: OnEdgesChange<Edge>;
  onConnect: OnConnect;
  onBeforeDelete: OnBeforeDelete<Node, Edge>;
  onViewportChange: (viewport: Viewport) => void;
  togglePlacement: () => void;
  addNote: (position: XYPosition) => void;
  save: () => void;
  restore: () => void;
  undo: () => void;
  redo: () => void;
};

// #region saved-fields
/** 存档只取这些字段。selected、dragging、measured 由画布在运行时产生，不进存档 */
function toSavedNode(node: Node): Node {
  const { id, type, position, data, parentId, sourcePosition, targetPosition } = node;
  const { ariaLabel, domAttributes } = node;
  return {
    id,
    type,
    position,
    data,
    parentId,
    sourcePosition,
    targetPosition,
    ariaLabel,
    domAttributes,
  };
}

function toSavedEdge(edge: Edge): Edge {
  const { id, source, target, sourceHandle, targetHandle, markerEnd } = edge;
  const { ariaLabel, domAttributes } = edge;
  return { id, source, target, sourceHandle, targetHandle, markerEnd, ariaLabel, domAttributes };
}
// #endregion saved-fields

// #region record
const HISTORY_LIMIT = 100;

/** 编辑之前调用：把当前的图记进历史，并作废重做 */
function record({ nodes, edges, past }: DraftState) {
  return {
    past: [...past, { nodes, edges }].slice(-HISTORY_LIMIT),
    future: [],
    movingByKeys: false,
  };
}

/** 这批变更是不是一次移动的开头。拖动途中和松手那一批都不是 */
function startsMove(changes: NodeChangeset<Node>, nodes: Node[]) {
  return changes.getByType('position').length > 0 && !nodes.some((node) => node.dragging);
}
// #endregion record

let nextNote = 1;

export const draftStore = createStore<DraftState>((set) => ({
  nodes: initialNodes,
  edges: initialEdges,
  viewport: initialViewport,
  placing: false,
  snapshot: undefined,
  status: '尚未保存快照',
  past: [],
  future: [],
  movingByKeys: false,

  // #region nodes-change
  onNodesChange: (changes) =>
    set((state) => {
      const nodes = changes.applyTo(state.nodes);
      if (!startsMove(changes, state.nodes)) {
        const selecting = changes.getByType('select').length > 0;
        return selecting ? { nodes, movingByKeys: false } : { nodes };
      }
      const byKeys = !nodes.some((node) => node.dragging);
      if (byKeys && state.movingByKeys) return { nodes };
      return { ...record(state), nodes, movingByKeys: byKeys };
    }),
  // #endregion nodes-change

  // #region edges-change
  onEdgesChange: (changes) => set(({ edges }) => ({ edges: changes.applyTo(edges) })),
  onConnect: (connection) =>
    set((state) => {
      const { source, target } = connection;
      const name = spoken(`从 ${source} 到 ${target}`, '连线');
      const edges = addEdge({ ...connection, ...name }, state.edges);
      return edges === state.edges ? {} : { ...record(state), edges };
    }),
  onBeforeDelete: ({ nodes, edges }) => {
    if (nodes.length + edges.length > 0) set(record);
    return Promise.resolve(true);
  },
  // #endregion edges-change

  // #region placement
  onViewportChange: (viewport) => set({ viewport }),
  togglePlacement: () => set(({ placing }) => ({ placing: !placing })),
  addNote: (position) =>
    set((state) => {
      if (!state.placing) return {};
      const id = `note-${nextNote++}`;
      const data = { label: '核对备注' };
      const note: Node = { id, data, position, ...spoken('核对备注', '备注') };
      return { ...record(state), nodes: [...state.nodes, note], placing: false };
    }),
  // #endregion placement

  // #region snapshot
  save: () =>
    set(({ nodes, edges, viewport }) => ({
      snapshot: { nodes: nodes.map(toSavedNode), edges: edges.map(toSavedEdge), viewport },
      status: '已保存当前草稿',
    })),
  restore: () =>
    set((state) => {
      if (!state.snapshot) return {};
      return {
        ...record(state),
        ...state.snapshot,
        placing: false,
        status: '已恢复保存的草稿',
      };
    }),
  // #endregion snapshot

  // #region undo
  undo: () =>
    set(({ nodes, edges, past, future }) => {
      const previous = past.at(-1);
      if (!previous || nodes.some((node) => node.dragging)) return {};
      return {
        ...previous,
        past: past.slice(0, -1),
        future: [{ nodes, edges }, ...future],
        movingByKeys: false,
      };
    }),
  redo: () =>
    set(({ nodes, edges, past, future }) => {
      const [next, ...rest] = future;
      if (!next || nodes.some((node) => node.dragging)) return {};
      return { ...next, past: [...past, { nodes, edges }], future: rest, movingByKeys: false };
    }),
  // #endregion undo
}));
