import {
  addEdge,
  type Edge,
  type Node,
  type OnBeforeDelete,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import { initialEdges, initialNodes, initialViewport } from './initialFlow.ts';
import { createStore } from './store.ts';

export type Graph = { nodes: Node[]; edges: Edge[] };
export type Snapshot = Graph & { viewport: Viewport };

export type DraftState = Graph & {
  viewport: Viewport;
  placing: boolean;
  snapshot: Snapshot | undefined;
  status: string;
  /** 每一步编辑之后的图，第 0 项是最初的图 */
  timeline: Graph[];
  /** 现在在时间线的第几项 */
  at: number;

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

/** 存档只取这些字段。selected、dragging、measured 由画布在运行时产生，不进存档 */
function toSavedNode(node: Node): Node {
  const { id, type, position, data, parentId, sourcePosition, targetPosition } = node;
  return { id, type, position, data, parentId, sourcePosition, targetPosition };
}

function toSavedEdge(edge: Edge): Edge {
  const { id, source, target, sourceHandle, targetHandle, markerEnd } = edge;
  return { id, source, target, sourceHandle, targetHandle, markerEnd };
}

function commit({ timeline, at }: DraftState, { nodes, edges }: Graph) {
  return { nodes, edges, timeline: [...timeline.slice(0, at + 1), { nodes, edges }], at: at + 1 };
}

let nextNote = 1;

export const draftStore = createStore<DraftState>((set) => ({
  nodes: initialNodes,
  edges: initialEdges,
  viewport: initialViewport,
  placing: false,
  snapshot: undefined,
  status: '尚未保存快照',
  timeline: [{ nodes: initialNodes, edges: initialEdges }],
  at: 0,

  onNodesChange: (changes) =>
    set((state) => {
      const nodes = changes.applyTo(state.nodes);
      const settled = [...changes].some(
        (change) => change.type === 'remove' || (change.type === 'position' && !change.dragging),
      );
      return settled ? commit(state, { nodes, edges: state.edges }) : { nodes };
    }),
  onEdgesChange: (changes) =>
    set((state) => {
      const edges = changes.applyTo(state.edges);
      // 删节点时先收到连线的移除，再收到节点的移除：等节点那一批到了再一起记
      const alone = changes
        .getByType('remove')
        .some(({ id }) => state.edges.find((edge) => edge.id === id)?.selected);
      return alone ? commit(state, { nodes: state.nodes, edges }) : { edges };
    }),
  onConnect: (connection) =>
    set((state) => {
      const edges = addEdge(connection, state.edges);
      return edges.length === state.edges.length
        ? {}
        : commit(state, { nodes: state.nodes, edges });
    }),
  onBeforeDelete: () => Promise.resolve(true),

  onViewportChange: (viewport) => set({ viewport }),
  togglePlacement: () => set(({ placing }) => ({ placing: !placing })),
  addNote: (position) =>
    set((state) => {
      if (!state.placing) return {};
      const note: Node = { id: `note-${nextNote++}`, data: { label: '核对备注' }, position };
      return {
        ...commit(state, { nodes: [...state.nodes, note], edges: state.edges }),
        placing: false,
      };
    }),

  save: () =>
    set(({ nodes, edges, viewport }) => ({
      snapshot: { nodes: nodes.map(toSavedNode), edges: edges.map(toSavedEdge), viewport },
      status: '已保存当前草稿',
    })),
  restore: () =>
    set((state) => {
      if (!state.snapshot) return {};
      return {
        ...commit(state, state.snapshot),
        viewport: state.snapshot.viewport,
        placing: false,
        status: '已恢复保存的草稿',
      };
    }),

  undo: () => set(({ timeline, at }) => (at > 0 ? { ...timeline[at - 1]!, at: at - 1 } : {})),
  redo: () =>
    set(({ timeline, at }) =>
      at < timeline.length - 1 ? { ...timeline[at + 1]!, at: at + 1 } : {},
    ),
}));
