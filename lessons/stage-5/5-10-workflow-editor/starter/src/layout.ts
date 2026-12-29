import { definitionOf, casesOf, type FlowEdge, type FlowNode, type Graph } from './workflow.ts';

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

/** 第 3 步：每个节点放在第几列。比它所有上游里最靠右的那个再靠右一列 */
export function columnsOf(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): FlowNode[][] {
  void edges;
  return [[...nodes]];
}

/** 第 3 步：选中两个以上就只排选中的，否则排整张图。返回新的节点列表 */
export function arrange({ nodes }: Graph): FlowNode[] {
  return nodes;
}
