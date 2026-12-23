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

  // #region graph
  onNodesChange: (changes) => set(({ nodes }) => ({ nodes: changes.applyTo(nodes) })),
  onEdgesChange: (changes) => set(({ edges }) => ({ edges: changes.applyTo(edges) })),
  onConnect: (connection) =>
    set(({ edges }) => {
      const { source, target } = connection;
      const name = spoken(`从 ${source} 到 ${target}`, '连线');
      return { edges: addEdge({ ...connection, ...name }, edges) };
    }),
  // #endregion graph
  onBeforeDelete: () => Promise.resolve(true),

  // #region placement
  onViewportChange: (viewport) => set({ viewport }),
  togglePlacement: () => set(({ placing }) => ({ placing: !placing })),
  addNote: (position) =>
    set((state) => {
      if (!state.placing) return {};
      const id = `note-${nextNote++}`;
      const data = { label: '核对备注' };
      const note: Node = { id, data, position, ...spoken('核对备注', '备注') };
      return { nodes: [...state.nodes, note], placing: false };
    }),

  // #endregion placement

  // 第 3 步：快照和撤销
  save: () => {},
  restore: () => {},
  undo: () => {},
  redo: () => {},
}));
