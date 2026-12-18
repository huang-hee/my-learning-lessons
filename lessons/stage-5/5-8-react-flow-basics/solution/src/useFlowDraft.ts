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
  const [viewport, setViewport] = useState(initialViewport);
  const [placing, setPlacing] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [status, setStatus] = useState('尚未保存快照');
  const instance = useRef<ReactFlowInstance>(null);
  const nextNote = useRef(1);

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
  const onViewportChange = (next: Viewport) => setViewport(next);
  const togglePlacement = () => setPlacing((current) => !current);

  function place(clientPosition: XYPosition) {
    if (!placing || !instance.current) return;

    const position = instance.current.screenToFlowPosition(clientPosition);
    const id = `note-${nextNote.current++}`;
    const note: Node = { id, data: { label: '核对备注' }, position };
    setNodes((current) => [...current, note]);
    setPlacing(false);
  }
  // #endregion placement

  // #region snapshot
  function save() {
    setSnapshot({ nodes, edges, viewport });
    setStatus('已保存当前草稿');
  }

  function restore() {
    if (!snapshot) return;

    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    setViewport(snapshot.viewport);
    setPlacing(false);
    setStatus('已恢复保存的草稿');
  }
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
