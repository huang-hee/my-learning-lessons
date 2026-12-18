import type { Edge } from '@xyflow/react';
import type { WorkflowNode } from './workflow.ts';

export type ImportResult = { ok: true; edges: Edge[] } | { ok: false; message: string };

export function importEdges(text: string, nodes: readonly WorkflowNode[]): ImportResult {
  void text;
  void nodes;
  return { ok: false, message: '导入校验尚未实现。' };
}
