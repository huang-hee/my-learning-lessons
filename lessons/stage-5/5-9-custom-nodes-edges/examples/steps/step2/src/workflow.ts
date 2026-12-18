import type { Connection, Edge, Node } from '@xyflow/react';

export type Port = {
  id: string;
  label: string;
  kind: 'citation' | 'decision';
  direction: 'source' | 'target';
};

export type WorkflowNode = Node<{ title: string; detail: string; ports: Port[] }, 'workflow'>;
export type Endpoints = Pick<Edge, keyof Connection>;

export const kindLabels: Record<Port['kind'], string> = {
  citation: '条款引用',
  decision: '核对结论',
};

const policyOutput: Port = {
  id: 'excerpt',
  label: '住宿条款',
  kind: 'citation',
  direction: 'source',
};
const citationInput: Port = {
  id: 'citation',
  label: '制度条款',
  kind: 'citation',
  direction: 'target',
};
const previousInput: Port = {
  id: 'previous',
  label: '上游结论',
  kind: 'decision',
  direction: 'target',
};
const decisionOutput: Port = {
  id: 'decision',
  label: '结论',
  kind: 'decision',
  direction: 'source',
};

function node(
  id: string,
  x: number,
  y: number,
  title: string,
  detail: string,
  ports: Port[],
): WorkflowNode {
  return { id, type: 'workflow', position: { x, y }, data: { title, detail, ports } };
}

export const initialNodes: WorkflowNode[] = [
  node('policy', 0, 52, '读取制度', 'travel / expense-policy v2\n住宿上限 650 元／晚', [
    policyOutput,
  ]),
  node('region', 274, 0, '核对地区', '匹配适用范围', [
    citationInput,
    previousInput,
    decisionOutput,
  ]),
  node('amount', 550, 104, '核对金额', '核对每晚住宿上限', [
    citationInput,
    previousInput,
    decisionOutput,
  ]),
  node('notice', 824, 40, '起草通知', '整理依据与核对结论', [
    { ...citationInput, id: 'context' },
    { ...previousInput, id: 'result', label: '核对结论' },
    { ...decisionOutput, id: 'review', label: '复核请求' },
  ]),
];

export const policyToRegion: Connection = {
  source: 'policy',
  sourceHandle: 'excerpt',
  target: 'region',
  targetHandle: 'citation',
};
export const regionToAmount: Connection = {
  source: 'region',
  sourceHandle: 'decision',
  target: 'amount',
  targetHandle: 'previous',
};
export const amountToNotice: Connection = {
  source: 'amount',
  sourceHandle: 'decision',
  target: 'notice',
  targetHandle: 'result',
};
export const noticeToRegion: Connection = {
  source: 'notice',
  sourceHandle: 'review',
  target: 'region',
  targetHandle: 'previous',
};

// #region edge-identity
export function toEdge(connection: Endpoints): Edge {
  const { source, sourceHandle, target, targetHandle } = connection;
  return { ...connection, id: JSON.stringify([source, sourceHandle, target, targetHandle]) };
}

// #endregion edge-identity

export const initialEdges = [toEdge(policyToRegion)];
