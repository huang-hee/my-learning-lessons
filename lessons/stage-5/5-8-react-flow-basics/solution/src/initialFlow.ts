import { MarkerType, Position, type Edge, type Node, type Viewport } from '@xyflow/react';

export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };

// #region accessible-name
/** 节点没有名字，类别只会念英文的 node 和 edge，都要自己补 */
export function spoken(name: string, role: '步骤' | '备注' | '连线') {
  return { ariaLabel: name, domAttributes: { 'aria-roledescription': role } };
}
// #endregion accessible-name

export const initialNodes: Node[] = [
  {
    id: 'question',
    type: 'input',
    data: { label: '① 核对住宿上限' },
    ...spoken('① 核对住宿上限', '步骤'),
    position: { x: 32, y: 36 },
    sourcePosition: Position.Bottom,
  },
  {
    id: 'lookup',
    data: { label: '② 查阅差旅制度 v2' },
    ...spoken('② 查阅差旅制度 v2', '步骤'),
    position: { x: 80, y: 148 },
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
  },
  {
    id: 'approval',
    type: 'output',
    data: { label: '③ 确认通知草稿' },
    ...spoken('③ 确认通知草稿', '步骤'),
    position: { x: 32, y: 260 },
    targetPosition: Position.Top,
  },
];

export const initialEdges: Edge[] = [
  {
    id: 'question-lookup',
    source: 'question',
    target: 'lookup',
    ...spoken('从 question 到 lookup', '连线'),
    markerEnd: { type: MarkerType.ArrowClosed },
  },
];
