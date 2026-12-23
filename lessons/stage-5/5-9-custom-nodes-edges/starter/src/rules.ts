import type { Endpoints, FlowNode } from './workflow.ts';

export type Rejection = 'id' | 'port' | 'self' | 'type' | 'duplicate' | 'full' | 'cycle';

export const rejectionText: Record<Rejection, string> = {
  id: '连线的编号重复。',
  port: '请从存在的输出端口连到存在的输入端口。',
  self: '节点不能连接到自身。',
  type: '输出与输入的数据类型不一致。',
  duplicate: '这对端口已经连接。',
  full: '这个输入端口只能接一条连线。',
  cycle: '目标节点已能沿已有连线回到源节点。',
};

export type Link = Endpoints & { id: string };

/** 可以接就返回 null。replacing 是正在改接的那条线，检查时当它不存在 */
export function validateConnection(
  candidate: Endpoints,
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  replacing?: string,
): Rejection | null {
  // 第 2 步：端口 → 自身 → 类型 → 重复 → 条数 → 成环
  void [candidate, nodes, edges, replacing];
  return null;
}

/** 一批连线里第一条不能接的。current 里端点没变的已经查过，不再查 */
export function findRejection(
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  current: readonly Link[] = [],
): { index: number; reason: Rejection } | null {
  // 第 2 步：新的、换了端点的逐条检查
  void [nodes, edges, current];
  return null;
}

/** 必接却没有接线的端口、必填却空着的参数，每处一句说明。只提醒，不拦着保存 */
export function findUnfinished(nodes: readonly FlowNode[], edges: readonly Endpoints[]): string[] {
  // 第 2 步
  void [nodes, edges];
  return [];
}
