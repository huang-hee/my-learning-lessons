import { MarkerType, Position, type Edge, type Node, type Viewport } from '@xyflow/react';

export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };

export const initialNodes: Node[] = [
  {
    id: 'question',
    type: 'input',
    data: { label: '① 核对住宿上限' },
    position: { x: 32, y: 36 },
    sourcePosition: Position.Bottom,
  },
  {
    id: 'lookup',
    data: { label: '② 查阅差旅制度 v2' },
    position: { x: 80, y: 148 },
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
  },
  {
    id: 'approval',
    type: 'output',
    data: { label: '③ 确认通知草稿' },
    position: { x: 32, y: 260 },
    targetPosition: Position.Top,
  },
];

export const initialEdges: Edge[] = [
  {
    id: 'question-lookup',
    source: 'question',
    target: 'lookup',
    markerEnd: { type: MarkerType.ArrowClosed },
  },
];
