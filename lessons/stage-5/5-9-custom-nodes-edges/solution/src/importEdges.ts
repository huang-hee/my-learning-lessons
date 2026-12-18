// #region read-connection
import type { Connection, Edge } from '@xyflow/react';
import { rejectionText, validateConnection } from './rules.ts';
import { toEdge, type WorkflowNode } from './workflow.ts';

export type ImportResult = { ok: true; edges: Edge[] } | { ok: false; message: string };

function readConnection(value: unknown): Connection | null {
  if (typeof value !== 'object' || value === null) return null;
  const { source, sourceHandle, target, targetHandle } = value as Record<string, unknown>;
  if (
    typeof source !== 'string' ||
    typeof sourceHandle !== 'string' ||
    typeof target !== 'string' ||
    typeof targetHandle !== 'string'
  ) {
    return null;
  }
  return { source, sourceHandle, target, targetHandle };
}
// #endregion read-connection

// #region import-edges
export function importEdges(text: string, nodes: readonly WorkflowNode[]): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, message: 'JSON 语法有误。' };
  }
  if (!Array.isArray(data)) return { ok: false, message: '请提供连线数组。' };

  const edges: Edge[] = [];
  for (const [index, value] of data.entries()) {
    const candidate = readConnection(value);
    if (!candidate) return { ok: false, message: `第 ${index + 1} 条连线缺少有效端口字段。` };
    const error = validateConnection(candidate, nodes, edges);
    if (error) return { ok: false, message: `第 ${index + 1} 条连线。${rejectionText[error]}` };
    edges.push(toEdge(candidate));
  }
  return { ok: true, edges };
}
// #endregion import-edges
