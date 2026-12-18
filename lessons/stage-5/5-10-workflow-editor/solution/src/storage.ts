import {
  checkLink,
  steps,
  type Link,
  type Step,
  type StepKind,
  type Workflow,
} from './workflow.ts';

// #region shape
type ReadResult = { ok: true; graph: Workflow } | { ok: false; reason: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
// #endregion shape

// #region read-node
function readNode(value: unknown): Step | undefined {
  if (!record(value) || !id(value['id']) || typeof value['kind'] !== 'string') return;
  const { id: key, kind, position } = value;
  if (!Object.hasOwn(steps, kind) || !record(position)) return;
  const { x, y } = position;
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y))
    return;
  return { id: key, kind: kind as StepKind, position: { x, y } };
}

function readEdge(value: unknown): Link | undefined {
  if (!record(value)) return;
  const { id: key, source, sourceHandle, target, targetHandle } = value;
  if (!id(key) || !id(source) || !id(sourceHandle) || !id(target) || !id(targetHandle)) return;
  return { id: key, source, sourceHandle, target, targetHandle };
}
// #endregion read-node

// #region envelope
export function serialize(graph: Workflow): string {
  return JSON.stringify({ version: 1, nodes: graph.nodes, edges: graph.edges }, null, 2);
}

export function parse(raw: string): ReadResult {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return { ok: false, reason: '无法解析这份 JSON。' };
  }
  if (
    !record(input) ||
    input['version'] !== 1 ||
    !Array.isArray(input['nodes']) ||
    !Array.isArray(input['edges'])
  ) {
    return { ok: false, reason: '工作流文件格式或版本不受支持。' };
  }

  return readGraph(input['nodes'], input['edges']);
}
// #endregion envelope

// #region read-graph
function readGraph(rawNodes: unknown[], rawEdges: unknown[]): ReadResult {
  const nodes: Step[] = [];
  const edges: Link[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const value of rawNodes) {
    const node = readNode(value);
    if (!node || nodeIds.has(node.id)) return { ok: false, reason: '节点内容无效或 ID 重复。' };
    nodes.push(node);
    nodeIds.add(node.id);
  }
  for (const value of rawEdges) {
    const edge = readEdge(value);
    if (!edge || edgeIds.has(edge.id)) return { ok: false, reason: '连线内容无效或 ID 重复。' };
    const reason = checkLink({ nodes, edges }, edge);
    if (reason) return { ok: false, reason };
    edges.push(edge);
    edgeIds.add(edge.id);
  }
  return { ok: true, graph: { nodes, edges } };
}
// #endregion read-graph
