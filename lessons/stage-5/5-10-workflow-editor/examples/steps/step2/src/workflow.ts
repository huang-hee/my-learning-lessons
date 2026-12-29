import type { Edge, Node, XYPosition } from '@xyflow/react';

// #region ports
/** 端口上流过的数据。any 只给不认识的节点用：查不到类型，不参与类型检查 */
export type DataType = 'citation' | 'decision' | 'text' | 'any';

export type Port = {
  id: string;
  label: string;
  type: DataType;
  /** 输入端口能不能接多条连线。不写就只能接一条；输出端口不限 */
  many?: boolean;
  /** 输入端口不接线，这个节点就没法执行 */
  required?: boolean;
};

export const typeLabels: Record<DataType, string> = {
  citation: '条款引用',
  decision: '核对结论',
  text: '文字',
  any: '类型未知',
};
// #endregion ports

// #region steps
export type BranchCase = { id: string; label: string };
export type Params = { readonly [name: string]: string | number | readonly BranchCase[] };
export type Field = {
  name: string;
  label: string;
  type: 'text' | 'number';
  /** 空着的话，这个节点就没法执行 */
  required?: boolean;
};

type StepDefinition = {
  label: string;
  fields: readonly Field[];
  defaults: Params;
  inputs: readonly Port[];
  /** 输出端口由参数算出来，不存进文件 */
  outputs: (params: Params) => readonly Port[];
};

const citationInput: Port = {
  id: 'citation',
  label: '制度条款',
  type: 'citation',
  required: true,
};
const previousInput: Port = { id: 'previous', label: '上游结论', type: 'decision', many: true };
const citationOutput: Port = { id: 'citation', label: '适用条款', type: 'citation' };
const decisionOutput: Port = { id: 'decision', label: '结论', type: 'decision' };

export const steps = {
  policy: {
    label: '读取制度',
    fields: [{ name: 'documentId', label: '制度编号', type: 'text' }],
    defaults: { documentId: 'expense-policy' },
    inputs: [],
    outputs: () => [citationOutput],
  },
  region: {
    label: '核对地区',
    fields: [{ name: 'region', label: '适用地区', type: 'text' }],
    defaults: { region: '全国' },
    inputs: [citationInput, previousInput],
    outputs: () => [citationOutput, decisionOutput],
  },
  // #region region-branch
  amount: {
    label: '核对金额',
    fields: [{ name: 'limit', label: '每晚上限（元）', type: 'number' }],
    defaults: { limit: 650 },
    inputs: [citationInput, previousInput],
    outputs: () => [decisionOutput],
  },
  branch: {
    label: '条件分支',
    // 上游内容里这个字段的值和哪个分支的编号完全相同，就走哪个出口；都对不上算失败
    fields: [{ name: 'field', label: '按哪个字段分', type: 'text', required: true }],
    defaults: {
      field: 'result',
      cases: [
        { id: 'c1', label: '超出上限' },
        { id: 'c2', label: '未超上限' },
      ],
    },
    inputs: [{ id: 'value', label: '判断依据', type: 'decision', required: true }],
    outputs: (params) =>
      casesOf(params).map(({ id, label }) => ({ id: `case:${id}`, label, type: 'decision' })),
  },
  // #endregion region-branch
  draft: {
    label: '起草通知',
    fields: [{ name: 'title', label: '通知标题', type: 'text' }],
    defaults: { title: '差旅核对结果' },
    inputs: [
      { id: 'decision', label: '核对结论', type: 'decision', many: true, required: true },
      { id: 'material', label: '附加材料', type: 'text' },
    ],
    outputs: () => [{ id: 'review', label: '复核请求', type: 'decision' }],
  },
} satisfies Record<string, StepDefinition>;

export type StepKind = keyof typeof steps;

export function definitionOf(kind: StepKind): StepDefinition {
  return steps[kind];
}

/** 文件里写的种类可能是任何值，没有登记过就没有默认参数 */
export function defaultsOf(kind: unknown): Params {
  return typeof kind === 'string' && Object.hasOwn(steps, kind)
    ? steps[kind as StepKind].defaults
    : {};
}

export function casesOf(params: Params): readonly BranchCase[] {
  return Array.isArray(params['cases']) ? (params['cases'] as readonly BranchCase[]) : [];
}
// #endregion steps

// #region flow-types
export type StepNode = Node<{ kind: StepKind; params: Params }, 'step'>;
/** 文件里有、这个版本不认识的节点。raw 是文件里的原样，导出时写回去 */
export type UnknownNode = Node<
  { kind: string; raw: Record<string, unknown>; inputs: string[]; outputs: string[] },
  'unknown'
>;
export type FlowNode = StepNode | UnknownNode;
export type Endpoints = {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
};
export type FlowEdge = Edge & Endpoints;
export type Graph = { nodes: FlowNode[]; edges: FlowEdge[] };

export type NodePorts = { inputs: readonly Port[]; outputs: readonly Port[] };

/** 认识的节点从种类和参数算出端口；不认识的节点只有文件里连线用到的那些 */
export function portsOf(node: FlowNode): NodePorts {
  if (node.type === 'unknown') {
    const { inputs, outputs } = node.data;
    const port = (id: string): Port => ({ id, label: id, type: 'any', many: true });
    return { inputs: inputs.map(port), outputs: outputs.map(port) };
  }
  const { inputs, outputs } = definitionOf(node.data.kind);
  return { inputs, outputs: outputs(node.data.params) };
}
// #endregion flow-types

export function titleOf(data: FlowNode['data']): string {
  return Object.hasOwn(steps, data.kind) ? steps[data.kind as StepKind].label : data.kind;
}

// #region accessible-name
/** 画布不给节点起名字，类别也只会说英文的 node，都要自己补 */
function spoken(name: string, role: string) {
  return { ariaLabel: name, domAttributes: { 'aria-roledescription': role } };
}

export function createStep(
  id: string,
  kind: StepKind,
  position: XYPosition,
  params: Params = steps[kind].defaults,
): StepNode {
  const name = spoken(steps[kind].label, '步骤');
  return { id, type: 'step', position, data: { kind, params }, ...name };
}
// #endregion accessible-name

/** raw 是文件里的原样 */
export function createUnknown(
  id: string,
  kind: string,
  position: XYPosition,
  raw: Record<string, unknown>,
): UnknownNode {
  const data = { kind, raw, inputs: [], outputs: [] };
  return { id, type: 'unknown', position, data, ...spoken(`不认识的步骤 ${kind}`, '步骤') };
}

/** 连线两端的中文说明，用在连线清单里 */
export function describeEnds(edge: Endpoints, nodes: readonly FlowNode[]): string {
  const name = (id: string, handle: string, side: keyof NodePorts) => {
    const node = nodes.find((item) => item.id === id);
    if (!node) return `${id} · ${handle}`;
    const port = portsOf(node)[side].find((item) => item.id === handle);
    return `${titleOf(node.data)} · ${port?.label ?? handle}`;
  };
  const { source, sourceHandle, target, targetHandle } = edge;
  return `${name(source, sourceHandle, 'outputs')} → ${name(target, targetHandle, 'inputs')}`;
}

// #region edge-identity
/** 连线的编号只用来认出它，不含端点：改接以后还是同一条线 */
export function nextEdgeId(edges: readonly { id: string }[]): string {
  const used = new Set(edges.map((edge) => edge.id));
  let number = edges.length + 1;
  while (used.has(`link-${number}`)) number++;
  return `link-${number}`;
}

export function toFlowEdge(id: string, ends: Endpoints): FlowEdge {
  const { source, sourceHandle, target, targetHandle } = ends;
  const name = spoken(`从 ${source} 到 ${target}`, '连线');
  return { id, type: 'removable', source, sourceHandle, target, targetHandle, ...name };
}
// #endregion edge-identity

// #region copy-node
/** 没用过的节点编号：种类加序号 */
export function nextNodeId(kind: string, used: ReadonlySet<string>): string {
  let number = 1;
  while (used.has(`${kind}-${number}`)) number++;
  return `${kind}-${number}`;
}

/** 换编号和位置，内容不变。不认识的节点，文件原样里的编号也要一起换 */
export function copyNode(node: FlowNode, id: string, position: XYPosition): FlowNode {
  if (node.type === 'step') return createStep(id, node.data.kind, position, node.data.params);
  const copy = createUnknown(id, node.data.kind, position, { ...node.data.raw, id });
  const { inputs, outputs } = node.data;
  return { ...copy, data: { ...copy.data, inputs, outputs } };
}
// #endregion copy-node
