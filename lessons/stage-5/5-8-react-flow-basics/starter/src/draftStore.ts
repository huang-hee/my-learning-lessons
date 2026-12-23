import type {
  Edge,
  Node,
  OnBeforeDelete,
  OnConnect,
  OnEdgesChange,
  OnNodesChange,
  Viewport,
  XYPosition,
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

  // 第 1 步：把画布交来的变更写回这里的列表
  onNodesChange: () => {},
  onEdgesChange: () => {},
  onConnect: () => {},
  onBeforeDelete: () => Promise.resolve(true),

  // 第 2 步：视口和备注
  onViewportChange: () => {},
  togglePlacement: () => set(({ placing }) => ({ placing: !placing })),
  addNote: () => {},

  // 第 3 步：快照和撤销
  save: () => {},
  restore: () => {},
  undo: () => {},
  redo: () => {},
}));
