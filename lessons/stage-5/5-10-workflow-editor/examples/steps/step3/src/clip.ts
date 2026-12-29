import { boxOf, freeShift } from './layout.ts';
import { copyNode, nextNodeId, toFlowEdge, type Graph } from './workflow.ts';

export const unselect = <T extends { selected?: boolean }>(item: T): T =>
  item.selected ? { ...item, selected: false } : item;

// #region pick-selected
/** 选中的节点，和两端都选中的连线 */
export function pickSelected({ nodes, edges }: Graph): Graph {
  const picked = nodes.filter((node) => node.selected);
  const ids = new Set(picked.map((node) => node.id));
  return {
    nodes: picked,
    edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  };
}
// #endregion pick-selected

// #region insert-copy
/** 把 copied 里的内容放进 current：换新编号，挪到空处，只选中新放进来的 */
export function insertCopy(copied: Graph, current: Graph): Graph {
  const nodeIds = new Set(current.nodes.map((node) => node.id));
  const newIds = new Map<string, string>();
  for (const { id, data } of copied.nodes) {
    const newId = nextNodeId(data.kind, nodeIds);
    nodeIds.add(newId);
    newIds.set(id, newId);
  }
  const down = freeShift(copied.nodes.map(boxOf), current.nodes.map(boxOf));
  const nodes = copied.nodes.map((node) => {
    const { x, y } = node.position;
    return { ...copyNode(node, newIds.get(node.id)!, { x, y: y + down }), selected: true };
  });

  const edgeIds = new Set(current.edges.map((edge) => edge.id));
  let number = 1;
  const edges = copied.edges.map((edge) => {
    while (edgeIds.has(`link-${number}`)) number++;
    const id = `link-${number++}`;
    const [source, target] = [newIds.get(edge.source)!, newIds.get(edge.target)!];
    return toFlowEdge(id, { ...edge, source, target });
  });
  return {
    nodes: [...current.nodes.map(unselect), ...nodes],
    edges: [...current.edges.map(unselect), ...edges],
  };
}
// #endregion insert-copy
