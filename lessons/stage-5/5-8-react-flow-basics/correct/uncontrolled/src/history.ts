import type { Edge, Node, Viewport } from '@xyflow/react';
import { createStore } from './store.ts';

export type Graph = { nodes: Node[]; edges: Edge[] };

/** 图放在画布内部，这里只有画布不管的状态 */
export const ui = createStore(() => ({
  placing: false,
  status: '尚未保存快照',
  saved: undefined as (Graph & { viewport: Viewport }) | undefined,
  past: [] as Graph[],
  future: [] as Graph[],
}));

export function remember(graph: Graph) {
  ui.setState(({ past }) => ({ past: [...past, graph], future: [] }));
}
