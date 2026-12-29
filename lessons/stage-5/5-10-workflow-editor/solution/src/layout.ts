import { sortByFlow } from './rules.ts';
import { definitionOf, casesOf, type FlowEdge, type FlowNode, type Graph } from './workflow.ts';

// #region boxes
export type Box = { x: number; y: number; width: number; height: number };

/** 节点占的地方。刚放进来、画布还没量过的，按内容往大里估 */
export function boxOf(node: FlowNode): Box {
  const { width = 208, height = estimateHeight(node) } = node.measured ?? {};
  return { ...node.position, width, height };
}

function estimateHeight({ type, data }: FlowNode): number {
  if (type === 'unknown') return 120;
  const { fields, inputs } = definitionOf(data.kind);
  const cases = casesOf(data.params).length;
  return 130 + fields.length * 55 + inputs.length * 50 + cases * 90;
}

const GAP = 40;
/** 位置都落在 10 的倍数上，和画布拖动时的吸附一致，排完再拖不会先跳一下 */
export const GRID = 10;
const snapUp = (value: number) => Math.ceil(value / GRID) * GRID;

/** 把 group 整体往下挪多少，才不压住 others 里的任何一个 */
export function freeShift(group: readonly Box[], others: readonly Box[]): number {
  let shift = 0;
  for (;;) {
    let next = shift;
    for (const own of group)
      for (const other of others) {
        const apart =
          own.x + own.width <= other.x ||
          other.x + other.width <= own.x ||
          own.y + shift + own.height <= other.y ||
          other.y + other.height <= own.y + shift;
        if (!apart) next = Math.max(next, snapUp(other.y + other.height + GAP - own.y));
      }
    if (next === shift) return shift;
    shift = next;
  }
}
// #endregion boxes

// #region columns
/** 每个节点放在第几列：比它所有上游里最靠右的那个再靠右一列 */
export function columnsOf(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): FlowNode[][] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inner = edges.filter((edge) => byId.has(edge.source) && byId.has(edge.target));
  const upstream = Map.groupBy(inner, (edge) => edge.target);

  const columnById = new Map<string, number>();
  const columns: FlowNode[][] = [];
  // 按先后走，轮到一个节点时，它的上游都已经有了列
  for (const id of sortByFlow(byId.keys(), inner)) {
    const sources = upstream.get(id) ?? [];
    const column = Math.max(0, ...sources.map((edge) => columnById.get(edge.source)! + 1));
    columnById.set(id, column);
    (columns[column] ??= []).push(byId.get(id)!);
  }
  return columns;
}
// #endregion columns

// #region arrange
const COLUMN_GAP = 80;

/** 选中两个以上就只排选中的，否则排整张图。返回新的节点列表 */
export function arrange({ nodes, edges }: Graph): FlowNode[] {
  const selected = nodes.filter((node) => node.selected);
  const group = selected.length > 1 ? selected : nodes;
  const boxes = new Map(group.map((node) => [node.id, boxOf(node)]));
  const left = Math.min(...group.map((node) => node.position.x));
  const top = Math.min(...group.map((node) => node.position.y));

  const placed = new Map<string, Box>();
  let x = left;
  for (const column of columnsOf(group, edges)) {
    let y = 0;
    const sorted = sortBySource(column, edges, placed);
    const height = sorted.reduce((sum, { id }) => sum + boxes.get(id)!.height + GAP, -GAP);
    for (const { id } of sorted) {
      const box = boxes.get(id)!;
      // 每一列都以 y = 0 为中线
      placed.set(id, { ...box, x, y: snapUp(y - height / 2) });
      y += box.height + GAP;
    }
    x += snapUp(Math.max(...column.map(({ id }) => boxes.get(id)!.width)) + COLUMN_GAP);
  }

  // 排好以后左上角还在原处，再往下让开没参加排列的节点
  const down = top - Math.min(...Array.from(placed.values(), (box) => box.y));
  const moved = Array.from(placed.values(), (box) => ({ ...box, y: box.y + down }));
  const others = nodes.filter((node) => !placed.has(node.id)).map(boxOf);
  const shift = down + freeShift(moved, others);
  return nodes.map((node) => {
    const box = placed.get(node.id);
    return box ? { ...node, position: { x: box.x, y: box.y + shift } } : node;
  });
}
// #endregion arrange

// #region sort-by-source
/** 同一列里，按上游的平均高度排上下，线就少交叉。没有上游的按现在的高度 */
function sortBySource(
  column: readonly FlowNode[],
  edges: readonly FlowEdge[],
  placed: ReadonlyMap<string, Box>,
): FlowNode[] {
  const middle = (box: Box) => box.y + box.height / 2;
  const heights = new Map(
    column.map((node) => {
      const sources = edges.filter((edge) => edge.target === node.id && placed.has(edge.source));
      const sum = sources.reduce((total, edge) => total + middle(placed.get(edge.source)!), 0);
      return [node.id, sources.length > 0 ? sum / sources.length : node.position.y];
    }),
  );
  return column.toSorted(
    (a, b) => heights.get(a.id)! - heights.get(b.id)! || a.position.y - b.position.y,
  );
}
// #endregion sort-by-source
