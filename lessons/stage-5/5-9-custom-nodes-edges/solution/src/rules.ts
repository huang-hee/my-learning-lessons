import type { Edge } from '@xyflow/react';
import type { Endpoints, WorkflowNode } from './workflow.ts';

export type Rejection = 'port' | 'type' | 'duplicate' | 'self' | 'cycle';

export const rejectionText: Record<Rejection, string> = {
  port: '请从存在的输出端口连到存在的输入端口。',
  type: '输出与输入的数据类型不一致。',
  duplicate: '这对端口已经连接。',
  self: '节点不能连接到自身。',
  cycle: '目标节点已能沿已有连线回到源节点。',
};

// #region can-reach
function canReach(start: string, goal: string, edges: readonly Edge[]): boolean {
  const downstream = new Map<string, string[]>();
  for (const edge of edges) {
    const next = downstream.get(edge.source) ?? [];
    next.push(edge.target);
    downstream.set(edge.source, next);
  }

  const visited = new Set<string>();
  const pending = [start];
  for (;;) {
    const current = pending.pop();
    if (current === undefined) return false;
    if (current === goal) return true;
    if (!visited.has(current)) {
      visited.add(current);
      for (const next of downstream.get(current) ?? []) pending.push(next);
    }
  }
}
// #endregion can-reach

// #region validate-connection
export function validateConnection(
  candidate: Endpoints,
  nodes: readonly WorkflowNode[],
  edges: readonly Edge[],
): Rejection | null {
  const { source, sourceHandle, target, targetHandle } = candidate;
  const output = nodes
    .find((node) => node.id === source)
    ?.data.ports.find((port) => port.id === sourceHandle && port.direction === 'source');
  const input = nodes
    .find((node) => node.id === target)
    ?.data.ports.find((port) => port.id === targetHandle && port.direction === 'target');
  if (!output || !input) return 'port';
  if (source === target) return 'self';
  if (output.kind !== input.kind) return 'type';

  const duplicate = edges.some(
    (edge) =>
      edge.source === source &&
      edge.sourceHandle === sourceHandle &&
      edge.target === target &&
      edge.targetHandle === targetHandle,
  );
  if (duplicate) return 'duplicate';
  return canReach(target, source, edges) ? 'cycle' : null;
}
// #endregion validate-connection
