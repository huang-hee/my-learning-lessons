import type { Workflow } from './workflow.ts';

// #region shape
type ReadResult = { ok: true; graph: Workflow } | { ok: false; reason: string };
// #endregion shape

// #region read-node
// #endregion read-node

// #region envelope
export function serialize(graph: Workflow): string {
  return JSON.stringify(graph, null, 2);
}

export function parse(raw: string): ReadResult {
  void raw;
  return { ok: false, reason: '读取工作流的功能尚未完成。' };
}
// #endregion envelope

// #region read-graph
// #endregion read-graph
