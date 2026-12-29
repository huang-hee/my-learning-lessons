import { json } from 'node:stream/consumers';

// #region path
/**
 * 读一份堆快照，从根出发找到某个类的实例，返回一路上经过的引用。
 * 快照里节点和边各是一个长数组，每个节点占 node_fields 个数，边按节点的顺序挨着放。
 */
export async function pathTo(stream, className) {
  const { snapshot, nodes, edges, strings } = await json(stream);
  const { node_fields: nodeFields, edge_fields: edgeFields, edge_types: types } = snapshot.meta;
  const [size, step] = [nodeFields.length, edgeFields.length];
  const at = (index, field) => nodes[index + nodeFields.indexOf(field)];

  const firstEdge = new Map();
  for (let node = 0, edge = 0; node < nodes.length; node += size) {
    firstEdge.set(node, edge);
    edge += at(node, 'edge_count') * step;
  }
  const cameFrom = new Map([[0, undefined]]);
  for (const node of cameFrom.keys()) {
    const isTarget =
      strings[at(node, 'name')] === className && at(node, 'type') === OBJECT && node !== 0;
    if (isTarget) return describe(node);
    const start = firstEdge.get(node);
    for (let edge = start; edge < start + at(node, 'edge_count') * step; edge += step) {
      const [type, label, target] = edges.slice(edge, edge + 3);
      const kind = types[0][type];
      if (kind === 'weak' || kind === 'shortcut' || cameFrom.has(target)) continue;
      const name = kind === 'element' || kind === 'hidden' ? `[${label}]` : strings[label];
      cameFrom.set(target, { node, name, kind });
    }
  }
  return undefined;

  /** 根下面有几层引擎自己的节点，从第一个有名字的变量开始写 */
  function describe(node) {
    const path = [];
    for (let child = node, step = cameFrom.get(node); step; step = cameFrom.get(child)) {
      path.unshift({ ...step, to: strings[at(child, 'name')] || '（引擎内部）' });
      child = step.node;
    }
    return path
      .slice(path.findIndex(({ kind }) => kind === 'context'))
      .map(({ name, to }) => `${name}: ${to}`);
  }
}
// #endregion path

/** 节点类型表里 object 的下标 */
const OBJECT = 3;
