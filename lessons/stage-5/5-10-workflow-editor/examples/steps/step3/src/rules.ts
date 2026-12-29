import { casesOf, definitionOf, portsOf } from './workflow.ts';
import type { DataType, Endpoints, FlowNode, NodePorts } from './workflow.ts';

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

// #region check-ends
const inputKey = ({ target, targetHandle }: Pick<Endpoints, 'target' | 'targetHandle'>) =>
  JSON.stringify([target, targetHandle]);
const outputKey = ({ source, sourceHandle }: Pick<Endpoints, 'source' | 'sourceHandle'>) =>
  JSON.stringify([source, sourceHandle]);

/** 输入端口 → 已经接在上面的输出端口 */
type Taken = Map<string, Set<string>>;

function take(taken: Taken, edge: Endpoints) {
  const outputs = taken.get(inputKey(edge)) ?? new Set();
  taken.set(inputKey(edge), outputs.add(outputKey(edge)));
}

/** 除了成环以外的规则。只看这条线的两端，不用走整张图 */
function checkEnds(
  candidate: Endpoints,
  portsById: (id: string) => NodePorts | undefined,
  taken: Taken,
): Rejection | null {
  const { source, sourceHandle, target, targetHandle } = candidate;
  const output = portsById(source)?.outputs.find(({ id }) => id === sourceHandle);
  const input = portsById(target)?.inputs.find(({ id }) => id === targetHandle);
  if (!output || !input) return 'port';
  if (source === target) return 'self';
  if (!canFeed(output.type, input.type)) return 'type';
  const connected = taken.get(inputKey(candidate));
  if (connected?.has(outputKey(candidate))) return 'duplicate';
  return connected && !input.many ? 'full' : null;
}
// #endregion check-ends

// #region validate-connection
/** 一条线能不能接，可以接就返回 null。replacing 是正在改接的那条线，检查时当它不存在 */
export function validateConnection(
  candidate: Endpoints,
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  replacing?: string,
): Rejection | null {
  const others = edges.filter((edge) => edge.id !== replacing);
  const taken: Taken = new Map();
  for (const edge of others) take(taken, edge);
  const portsById = (id: string) => {
    const node = nodes.find((item) => item.id === id);
    return node && portsOf(node);
  };
  const reason = checkEnds(candidate, portsById, taken);
  if (reason) return reason;
  return canReach(candidate.target, candidate.source, others) ? 'cycle' : null;
}
// #endregion validate-connection

// #region sort-by-flow
/** 按先后排好的节点编号，上游一定在下游前面。有环时，环上和环下游的节点排不出来，不在结果里 */
export function sortByFlow(ids: Iterable<string>, edges: readonly Endpoints[]): string[] {
  const waiting = new Map(Array.from(ids, (id) => [id, 0]));
  const downstream = new Map<string, string[]>();
  for (const { source, target } of edges) {
    waiting.set(target, (waiting.get(target) ?? 0) + 1);
    const next = downstream.get(source);
    if (next) next.push(target);
    else downstream.set(source, [target]);
  }
  const sorted = [...waiting].filter(([, count]) => count === 0).map(([id]) => id);
  for (const id of sorted)
    for (const next of downstream.get(id) ?? []) {
      const left = waiting.get(next)! - 1;
      waiting.set(next, left);
      if (left === 0) sorted.push(next);
    }
  return sorted;
}
// #endregion sort-by-flow

// #region find-rejection
const sameEnds = (a: Endpoints, b: Endpoints) =>
  inputKey(a) === inputKey(b) && outputKey(a) === outputKey(b);

/** 一批连线里第一条不能接的。current 里端点没变的已经查过，不再查 */
export function findRejection(
  nodes: readonly FlowNode[],
  edges: readonly Link[],
  current: readonly Link[] = [],
): { index: number; reason: Rejection } | null {
  if (edges === current) return null;
  const ids = new Set<string>();
  const repeated = edges.findIndex(({ id }) => ids.size === ids.add(id).size);
  if (repeated >= 0) return { index: repeated, reason: 'id' };

  const known = new Map(current.map((edge) => [edge.id, edge]));
  const isKnown = (edge: Link) => {
    const old = known.get(edge.id);
    return old !== undefined && sameEnds(old, edge);
  };
  const accepted = edges.filter(isKnown);
  const added = edges.filter((edge) => !isKnown(edge));
  if (added.length === 0) return null;

  const ports = new Map(nodes.map((node) => [node.id, portsOf(node)]));
  const taken: Taken = new Map();
  for (const edge of accepted) take(taken, edge);
  let reason: Rejection | null = null;
  let good = 0;
  for (const edge of added) {
    reason = checkEnds(edge, (id) => ports.get(id), taken);
    if (reason) break;
    take(taken, edge);
    good++;
  }

  // 整批只排一次。排得出先后就没有环，有环再二分找出是加到哪一条时出现的
  const loops = (count: number) =>
    sortByFlow(ports.keys(), [...accepted, ...added.slice(0, count)]).length < ports.size;
  if (loops(good)) {
    let fine = 0;
    while (good - fine > 1) {
      const middle = (fine + good) >> 1;
      if (loops(middle)) good = middle;
      else fine = middle;
    }
    return { index: edges.indexOf(added[good - 1]!), reason: 'cycle' };
  }
  return reason && { index: edges.indexOf(added[good]!), reason };
}
// #endregion find-rejection

// #region settle-edges
/** 节点从 before 变成 nodes 以后，去掉接不上的连线。什么都不用去掉时，原样返回 edges */
export function settleEdges<T extends Link>(
  edges: T[],
  nodes: readonly FlowNode[],
  before: readonly FlowNode[],
): T[] {
  const old = new Map(before.map((node) => [node.id, node.data]));
  // 编号变了的节点在 old 里找不到，也算变了。拖动只换位置，不用算端口
  const changed = nodes.filter((node) => old.get(node.id) !== node.data);
  if (changed.length === 0 && nodes.length === before.length) return edges;

  const ports = new Map(nodes.map((node) => [node.id, portsOf(node)]));
  const kept = edges.filter(
    ({ source, sourceHandle, target, targetHandle }) =>
      ports.get(source)?.outputs.some(({ id }) => id === sourceHandle) &&
      ports.get(target)?.inputs.some(({ id }) => id === targetHandle),
  );
  // 换了种类，同名端口的类型和条数也可能变，剩下的逐条重查
  const newKind = changed.some(
    (node) => old.has(node.id) && old.get(node.id)!.kind !== node.data.kind,
  );
  if (!newKind) return kept.length === edges.length ? edges : kept;
  const valid: T[] = [];
  for (const edge of kept) if (!validateConnection(edge, nodes, valid)) valid.push(edge);
  return valid;
}
// #endregion settle-edges

// #region find-problems
/** 节点编号 → 它还缺什么。整张图的问题放在空编号下。草稿可以有问题，运行之前要全部补上 */
export function findProblems(
  nodes: readonly FlowNode[],
  edges: readonly Endpoints[],
): ReadonlyMap<string, readonly string[]> {
  const connected = new Set(edges.map(inputKey));
  const problems = new Map<string, readonly string[]>();
  if (nodes.length === 0) problems.set('', ['还没有步骤']);
  for (const node of nodes) {
    const found = problemsOf(node, (port) =>
      connected.has(inputKey({ target: node.id, targetHandle: port })),
    );
    if (found.length > 0) problems.set(node.id, found);
  }
  return problems;
}
// #endregion find-problems

// #region problems-of
const isBlank = (value: unknown) =>
  value === undefined || (typeof value === 'string' && value.trim() === '');

function problemsOf(node: FlowNode, isConnected: (port: string) => boolean): string[] {
  if (node.type === 'unknown') return ['这个版本不认识这种步骤'];
  const { kind, params } = node.data;
  const { inputs, fields } = definitionOf(kind);
  const found = [
    ...inputs
      .filter((port) => port.required && !isConnected(port.id))
      .map((port) => `「${port.label}」没有接线`),
    ...fields
      .filter((field) => field.required && isBlank(params[field.name]))
      .map((field) => `「${field.label}」没有填`),
  ];
  if (kind === 'branch' && casesOf(params).length === 0) found.push('至少要有一个分支');
  return found;
}
// #endregion problems-of
