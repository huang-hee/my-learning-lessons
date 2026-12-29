import { findRejection, rejectionText } from './rules.ts';
import {
  createStep,
  createUnknown,
  defaultsOf,
  definitionOf,
  steps,
  toFlowEdge,
  type BranchCase,
  type Endpoints,
  type FlowEdge,
  type FlowNode,
  type Params,
  type StepKind,
} from './workflow.ts';

// #region document-types
/** 存进文件的图。只有图本身的内容，没有选中、拖动、尺寸这些界面状态 */
export type FlowDocument = {
  version: 2;
  nodes: DocumentNode[];
  edges: (Endpoints & { id: string })[];
};
export type DocumentNode = {
  id: string;
  kind: string;
  position: { x: number; y: number };
  params: Params;
};
// #endregion document-types

export type ReadResult =
  { ok: true; nodes: FlowNode[]; edges: FlowEdge[] } | { ok: false; message: string };

// #region to-document
export function toDocument(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): FlowDocument {
  return {
    version: 2,
    nodes: nodes.map(({ id, type, position, data }) => {
      const place = { x: position.x, y: position.y };
      // 不认识的节点把文件里的原样写回去，只更新位置
      if (type === 'unknown') return { ...data.raw, position: place } as DocumentNode;
      return { id, kind: data.kind, position: place, params: data.params };
    }),
    edges: edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({
      id,
      source,
      sourceHandle,
      target,
      targetHandle,
    })),
  };
}
// #endregion to-document

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

// #region migrate
/** 把旧版本的内容改成现在的样子。每一版只写一步，旧文件依次走过去 */
const migrations = new Map<unknown, (file: Fields) => Fields>([
  // 第 1 版的节点没有 params，补上各个种类的默认值
  [1, (file) => ({ ...file, version: 2, nodes: withParams(file['nodes']) })],
]);

function withParams(nodes: unknown): unknown {
  if (!Array.isArray(nodes)) return nodes;
  return nodes.map((node: unknown) =>
    isFields(node) ? { params: defaultsOf(node['kind']), ...node } : node,
  );
}

// #endregion migrate

// #region rename-input
/**
 * branch 的输入端口原来叫 decision，现在叫 value。
 * 文件的结构没有变，版本号也没有升，所以两版的文件里都可能有旧名字
 */
function renameBranchInput(file: Fields): Fields {
  const { nodes, edges } = file;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return file;
  const branches = new Set(
    nodes
      .filter((node: unknown): node is Fields => isFields(node) && node['kind'] === 'branch')
      .map((node) => node['id']),
  );
  const renamed = edges.map((edge: unknown) =>
    isFields(edge) && branches.has(edge['target']) && edge['targetHandle'] === 'decision'
      ? { ...edge, targetHandle: 'value' }
      : edge,
  );
  return { ...file, edges: renamed };
}

function migrate(file: Fields): Fields | undefined {
  let current = file;
  while (current['version'] !== 2) {
    const step = migrations.get(current['version']);
    if (!step) return undefined;
    current = step(current);
  }
  return renameBranchInput(current);
}
// #endregion rename-input

// #region read-params
function readCases(value: unknown): BranchCase[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cases: BranchCase[] = [];
  for (const item of value as unknown[]) {
    if (!isFields(item) || !isId(item['id']) || typeof item['label'] !== 'string') return undefined;
    if (cases.some(({ id }) => id === item['id'])) return undefined;
    cases.push({ id: item['id'], label: item['label'] });
  }
  return cases;
}

/** 缺的参数补默认值，类型不对就返回 undefined。branch 的参数决定走哪个出口，缺了不能替它猜 */
function readParams(kind: StepKind, value: Fields): Params | undefined {
  const params: Record<string, Params[string]> = {};
  for (const [name, fallback] of Object.entries(definitionOf(kind).defaults)) {
    const given = value[name];
    if (given === undefined) {
      if (kind === 'branch') return undefined;
      params[name] = fallback;
    } else if (typeof fallback === 'object') {
      const cases = readCases(given);
      if (!cases) return undefined;
      params[name] = cases;
    } else if (typeof given === typeof fallback) params[name] = given as string | number;
    else return undefined;
  }
  return params;
}
// #endregion read-params

/** 离原点太远的节点，适应画布以后谁都看不见 */
const FAR = 1_000_000;
const isNear = (value: unknown): value is number =>
  typeof value === 'number' && Math.abs(value) <= FAR;

// #region read-node
function readNode(value: unknown): FlowNode | undefined {
  if (!isFields(value) || !isId(value['id']) || !isId(value['kind'])) return undefined;
  const { id, kind, position, params } = value;
  if (!isFields(position)) return undefined;
  const { x, y } = position;
  if (!isNear(x) || !isNear(y)) return undefined;
  const place = { x, y };
  // 不认识的节点里有什么都不检查，原样留着
  if (!Object.hasOwn(steps, kind)) return createUnknown(id, kind, place, value);

  const read = isFields(params) ? readParams(kind as StepKind, params) : undefined;
  return read && createStep(id, kind as StepKind, place, read);
}
// #endregion read-node

function readEnds(value: unknown): (Endpoints & { id: string }) | undefined {
  if (!isFields(value)) return undefined;
  const { id, source, sourceHandle, target, targetHandle } = value;
  if (!isId(id) || !isId(source) || !isId(sourceHandle) || !isId(target) || !isId(targetHandle))
    return undefined;
  return { id, source, sourceHandle, target, targetHandle };
}

// #region read-graph
/** 不认识的节点有哪些端口，只能从文件里的连线看出来 */
function addPort(node: FlowNode | undefined, side: 'inputs' | 'outputs', handle: string) {
  if (node?.type !== 'unknown' || node.data[side].includes(handle)) return;
  node.data[side].push(handle);
}

function readGraph(rawNodes: unknown[], rawEdges: unknown[]): ReadResult {
  const nodes = new Map<string, FlowNode>();
  for (const [index, value] of rawNodes.entries()) {
    const node = readNode(value);
    if (!node) return { ok: false, message: `第 ${index + 1} 个节点的内容不对。` };
    if (nodes.has(node.id)) return { ok: false, message: `第 ${index + 1} 个节点的编号重复。` };
    nodes.set(node.id, node);
  }

  const edges: FlowEdge[] = [];
  for (const [index, value] of rawEdges.entries()) {
    const ends = readEnds(value);
    if (!ends) return { ok: false, message: `第 ${index + 1} 条连线缺少编号或端点。` };
    addPort(nodes.get(ends.source), 'outputs', ends.sourceHandle);
    addPort(nodes.get(ends.target), 'inputs', ends.targetHandle);
    edges.push(toFlowEdge(ends.id, ends));
  }
  const list = [...nodes.values()];
  const rejected = findRejection(list, edges);
  if (rejected) {
    const { index, reason } = rejected;
    return { ok: false, message: `第 ${index + 1} 条连线：${rejectionText[reason]}` };
  }
  return { ok: true, nodes: list, edges };
}
// #endregion read-graph

// #region finite-numbers
/**
 * JSON 里没有无穷大。1e999 读进来是 Infinity，写出去变成 null，就再也读不回来，
 * 所以读和写都检查。返回一个传给 JSON.parse 或 JSON.stringify 的函数，它不改内容，只记下名字
 */
function watchNumbers() {
  const tooLarge: string[] = [];
  const visit = (name: string, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) tooLarge.push(name);
    return value;
  };
  const problem = () => (tooLarge.length > 0 ? `「${tooLarge[0]}」不是有限的数字。` : undefined);
  return { visit, problem };
}

export type WriteResult = { ok: true; text: string } | { ok: false; message: string };

export function writeDocument(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): WriteResult {
  const numbers = watchNumbers();
  const text = JSON.stringify(toDocument(nodes, edges), numbers.visit, 2);
  const message = numbers.problem();
  return message ? { ok: false, message } : { ok: true, text };
}
// #endregion finite-numbers

// #region read-document
export function readDocument(text: string): ReadResult {
  const numbers = watchNumbers();
  let raw: unknown;
  try {
    raw = JSON.parse(text, numbers.visit);
  } catch (error) {
    const message = error instanceof SyntaxError ? 'JSON 语法有误。' : '内容嵌套得太深。';
    return { ok: false, message };
  }
  const message = numbers.problem();
  if (message) return { ok: false, message };
  if (!isFields(raw)) return { ok: false, message: '文件里不是一张图。' };
  const file = migrate(raw);
  if (!file) {
    const version = JSON.stringify(raw['version']) ?? '空的';
    return { ok: false, message: `文件的版本是 ${version}，这里只能打开第 1 版和第 2 版。` };
  }
  if (!Array.isArray(file['nodes']) || !Array.isArray(file['edges']))
    return { ok: false, message: '缺少 nodes 或 edges。' };
  return readGraph(file['nodes'], file['edges']);
}
// #endregion read-document
