import { useRef, useState } from 'react';
import {
  addEdge,
  type Edge,
  type Node,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  type ReactFlowInstance,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import { initialEdges, initialNodes, initialViewport } from './initialFlow.ts';

type Snapshot = { nodes: Node[]; edges: Edge[]; viewport: Viewport };

export function useFlowDraft() {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  const [viewport] = useState(initialViewport);
  const [placing, setPlacing] = useState(false);
  const [snapshot] = useState<Snapshot>();
  const [status] = useState('尚未保存快照');
  const instance = useRef<ReactFlowInstance>(null);

  // #region graph
  const onNodesChange: OnNodesChange<Node> = (changes) => {
    setNodes((current) => changes.applyTo(current));
  };
  const onEdgesChange: OnEdgesChange<Edge> = (changes) => {
    setEdges((current) => changes.applyTo(current));
  };
  const onConnect: OnConnect = (connection) => {
    setEdges((current) => addEdge(connection, current));
  };
  // #endregion graph

  // #region placement
  const onInit = (flow: ReactFlowInstance) => {
    instance.current = flow;
  };
  const onViewportChange: (next: Viewport) => void = () => {};
  const togglePlacement = () => setPlacing((current) => !current);

  const place: (clientPosition: XYPosition) => void = () => {
    // 待实现：从浏览器坐标求出节点在流程图中的位置。
  };
  // #endregion placement

  // #region snapshot
  function save() {}

  function restore() {}
  // #endregion snapshot

  return {
    nodes,
    edges,
    viewport,
    placing,
    saved: snapshot !== undefined,
    status,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onViewportChange,
    onInit,
    togglePlacement,
    place,
    save,
    restore,
  };
}
