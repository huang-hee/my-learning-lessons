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

export function validateConnection(
  candidate: Endpoints,
  nodes: readonly WorkflowNode[],
  edges: readonly Edge[],
): Rejection | null {
  void candidate;
  void nodes;
  void edges;
  return null;
}
