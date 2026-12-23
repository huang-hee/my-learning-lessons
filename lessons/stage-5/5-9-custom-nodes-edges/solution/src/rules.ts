import { definitionOf, portsOf, titleOf } from './workflow.ts';
import type { DataType, Endpoints, FlowNode } from './workflow.ts';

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

// #region can-feed
/** 输入端口除了接同类型的数据，还能把哪些类型转成自己要的 */
const convertible: Partial<Record<DataType, readonly DataType[]>> = {
  text: ['citation', 'decision'],
};

function canFeed(output: DataType, input: DataType): boolean {
  if (output === input || output === 'any' || input === 'any') return true;
  return convertible[input]?.includes(output) ?? false;
}
// #endregion can-feed

// #region can-reach
/** 从 start 出发，沿连线的方向能不能走到 goal */
function canReach(start: string, goal: string, edges: readonly Endpoints[]): boolean {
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
/** 可以接就返回 null。replacing 是正在改接的那条线，检查时当它不存在 */
export function validateConnection(
  candidate: Endpoints,
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  replacing?: string,
): Rejection | null {
  const source = nodes.find((node) => node.id === candidate.source);
  const target = nodes.find((node) => node.id === candidate.target);
  const output = source && portsOf(source).outputs.find(({ id }) => id === candidate.sourceHandle);
  const input = target && portsOf(target).inputs.find(({ id }) => id === candidate.targetHandle);
  if (!output || !input) return 'port';
  if (source === target) return 'self';
  if (!canFeed(output.type, input.type)) return 'type';

  const others = edges.filter((edge) => edge.id !== replacing);
  const sameInput = others.filter(
    (edge) => edge.target === candidate.target && edge.targetHandle === candidate.targetHandle,
  );
  const duplicate = sameInput.some(
    (edge) => edge.source === candidate.source && edge.sourceHandle === candidate.sourceHandle,
  );
  if (duplicate) return 'duplicate';
  if (sameInput.length > 0 && !input.many) return 'full';
  return canReach(candidate.target, candidate.source, others) ? 'cycle' : null;
}
// #endregion validate-connection

// #region find-rejection
const sameEnds = (a: Endpoints, b: Endpoints) =>
  a.source === b.source &&
  a.sourceHandle === b.sourceHandle &&
  a.target === b.target &&
  a.targetHandle === b.targetHandle;

/** 一批连线里第一条不能接的。current 里端点没变的已经查过，不再查 */
export function findRejection(
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  current: readonly Link[] = [],
): { index: number; reason: Rejection } | null {
  const ids = new Set<string>();
  const repeated = edges.findIndex(({ id }) => ids.size === ids.add(id).size);
  if (repeated >= 0) return { index: repeated, reason: 'id' };

  const known = new Map(current.map((edge) => [edge.id, edge]));
  const isKnown = (edge: Link) => {
    const old = known.get(edge.id);
    return old !== undefined && sameEnds(old, edge);
  };
  const accepted = edges.filter(isKnown);
  for (const [index, edge] of edges.entries()) {
    if (isKnown(edge)) continue;
    const reason = validateConnection(edge, nodes, accepted);
    if (reason) return { index, reason };
    accepted.push(edge);
  }
  return null;
}
// #endregion find-rejection

// #region find-unfinished
/** 必接却没有接线的端口、必填却空着的参数，每处一句说明。只提醒，不拦着保存 */
export function findUnfinished(nodes: readonly FlowNode[], edges: readonly Endpoints[]): string[] {
  const connected = new Set(edges.map((edge) => JSON.stringify([edge.target, edge.targetHandle])));
  return nodes.flatMap((node) => {
    const name = `${titleOf(node.data)}（${node.id}）`;
    const ports = portsOf(node).inputs.filter(
      (port) => port.required && !connected.has(JSON.stringify([node.id, port.id])),
    );
    const { data } = node;
    const fields =
      'params' in data
        ? definitionOf(data.kind).fields.filter(
            (field) => field.required && data.params[field.name] === '',
          )
        : [];
    return [
      ...ports.map((port) => `${name}的「${port.label}」没有接线`),
      ...fields.map((field) => `${name}的「${field.label}」没有填`),
    ];
  });
}
// #endregion find-unfinished
