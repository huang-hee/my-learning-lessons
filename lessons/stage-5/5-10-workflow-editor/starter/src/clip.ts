import type { Graph } from './workflow.ts';

export const unselect = <T extends { selected?: boolean }>(item: T): T =>
  item.selected ? { ...item, selected: false } : item;

/** 第 2 步：选中的节点，和两端都选中的连线 */
export function pickSelected(graph: Graph): Graph {
  void graph;
  return { nodes: [], edges: [] };
}

/** 第 2 步：把 copied 里的内容放进 current。换新编号，挪到空处，只选中新放进来的 */
export function insertCopy(copied: Graph, current: Graph): Graph {
  void copied;
  return current;
}
