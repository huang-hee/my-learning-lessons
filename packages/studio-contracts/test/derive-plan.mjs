// 照执行计划的写法由定义和目录推出计划，用来核对手写的 fixtures/plan/valid/。
// 只处理合规的定义：不查环、引用和类型，那是编译器的事。
import { hashOf } from '../src/index.ts';

const DEFAULT_RETRY = { max: 0, backoffMs: 500, factor: 2, maxBackoffMs: 60000 };

/** 一个节点的出口：each 指的那个数组参数里各项的 id 在前，fixed 在后，设了走 error 出口的再加 error */
export function portsOf(entry, node) {
  const each = entry.ports.each === undefined ? [] : node.params[entry.ports.each];
  const error = node.policy?.onError === 'route' ? ['error'] : [];
  return [...each.map(({ id }) => id), ...entry.ports.fixed, ...error];
}

/** 定义里参与执行的部分：去掉布局，定义的哈希对它算 */
export function logicOf(definition) {
  return { ...definition, layout: undefined };
}

/** catalog 是编译请求里的目录：节点类型，以及被调用的流程、智能体的版本和哈希 */
export function derivePlan(definition, catalog) {
  return {
    planVersion: 1,
    definition: { name: definition.name, hash: hashOf(logicOf(definition)) },
    inputs: definition.inputs,
    ...deriveLayer(definition, catalog),
    ...(definition.outputs === undefined ? {} : { outputs: definition.outputs }),
  };
}

function deriveLayer({ nodes, edges }, catalog) {
  const inbound = (id) =>
    edges
      .filter(({ to }) => to === id)
      .map(({ from, port = 'ok' }) => ({ from, port }))
      .sort((a, b) => compare(a.from, b.from) || compare(a.port, b.port));
  const levels = new Map();
  const levelOf = (id) => {
    if (!levels.has(id)) {
      levels.set(id, Math.max(-1, ...inbound(id).map(({ from }) => levelOf(from))) + 1);
    }
    return levels.get(id);
  };
  return {
    nodes: nodes
      .toSorted((a, b) => levelOf(a.id) - levelOf(b.id) || compare(a.id, b.id))
      .map((node) => deriveNode(node, inbound(node.id), nodes, edges, catalog)),
    entry: nodes
      .map(({ id }) => id)
      .filter((id) => inbound(id).length === 0)
      .sort(),
  };
}

function deriveNode(node, inbound, siblings, edges, catalog) {
  const entry = catalog.nodeTypes.find(
    ({ type, typeVersion }) => type === node.type && typeVersion === node.typeVersion,
  );
  const params = node.params ?? {};
  const inputs = node.inputs ?? {};
  const { by, kind, timeoutMs, retryable } = entry.run;
  const successors = (port) =>
    edges
      .filter((edge) => edge.from === node.id && (edge.port ?? 'ok') === port)
      .map(({ to }) => to)
      .sort();
  const siblingIds = new Set(siblings.map(({ id }) => id));
  return {
    id: node.id,
    type: node.type,
    typeVersion: node.typeVersion,
    ...(node.title === undefined ? {} : { title: node.title }),
    params: { ...params, ...pinnedAssets(params, node.type, catalog) },
    inputs,
    policy: {
      ...(timeoutMs === undefined ? {} : { timeoutMs: node.policy?.timeoutMs ?? timeoutMs }),
      ...(retryable ? { retry: { ...DEFAULT_RETRY, ...node.policy?.retry } } : {}),
      onError: node.policy?.onError ?? 'fail',
    },
    ...(by === 'executor'
      ? { kind: kind ?? (node.type === 'core/tool' ? params.tool : node.type) }
      : {}),
    in: inbound,
    out: Object.fromEntries(
      portsOf(entry, { ...node, params }).map((port) => [port, successors(port)]),
    ),
    refs: [...referencedNodes([params, inputs, node.body])]
      .filter((id) => siblingIds.has(id))
      .sort(),
    ...(node.body === undefined
      ? {}
      : { body: { ...deriveLayer(node.body, catalog), output: node.body.output } }),
  };
}

/** 智能体、子流程节点的参数补上目录里的版本和哈希 */
function pinnedAssets(params, type, { workflows, agents }) {
  if (type === 'core/agent') {
    const { name, version, hash } = agents.find((agent) => agent.name === params.agent.name);
    return { agent: { name, version, hash } };
  }
  if (type === 'core/subflow') {
    const { name, version, hash, planHash } = workflows.find(
      (workflow) => workflow.name === params.workflow.name,
    );
    return { workflow: { name, version, hash, planHash } };
  }
  return {};
}

function referencedNodes(value, found = new Set()) {
  if (value === null || typeof value !== 'object') return found;
  const texts = [value.ref, value.template].filter((text) => typeof text === 'string');
  for (const text of texts) {
    for (const [, id] of text.matchAll(/\bnodes\.([a-z][a-z0-9_]*)\./g)) found.add(id);
  }
  for (const child of Object.values(value)) referencedNodes(child, found);
  return found;
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
