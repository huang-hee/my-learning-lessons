import type { FlowDocument } from './shared/document.ts';
import { readDocument } from './shared/document.ts';
import { titleOf, type FlowEdge, type FlowNode } from './shared/workflow.ts';

// #region to-canvas
export type Canvas = { nodes: FlowNode[]; edges: FlowEdge[] };

/** 一版定义 → 画布上的节点和连线。里面没有运行的状态，所以一版只要算一次 */
export function toCanvas(graph: FlowDocument): Canvas {
  const file = readDocument(JSON.stringify(graph));
  if (!file.ok) throw new Error(file.message);
  return {
    // 名字从卡片上取，状态变了，读屏软件读到的名字也跟着变
    nodes: file.nodes.map((node) => ({
      ...node,
      ariaLabel: undefined,
      domAttributes: { ...node.domAttributes, 'aria-labelledby': labelId(node.id) },
    })),
    edges: file.edges.map((edge) => ({ ...edge, type: 'run' })),
  };
}

export const labelId = (nodeId: string) => `step-label-${nodeId}`;
// #endregion to-canvas

export function titleIn(nodes: readonly FlowNode[], id: string): string {
  const node = nodes.find((item) => item.id === id);
  return node ? titleOf(node.data) : id;
}
