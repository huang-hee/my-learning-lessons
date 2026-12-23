import type { Connection, Edge, EdgeChangeset, NodeChangeset } from '@xyflow/react';
import { readDocument, writeDocument } from './document.ts';
import {
  findRejection,
  findUnfinished,
  rejectionText,
  validateConnection,
  type Rejection,
} from './rules.ts';
import { createStore, type ReadonlyStore } from './store.ts';
import {
  initialEdges,
  initialNodes,
  nextEdgeId,
  portsOf,
  toFlowEdge,
  type Endpoints,
  type FlowEdge,
  type FlowNode,
  type Params,
} from './workflow.ts';

export type FlowState = {
  nodes: FlowNode[];
  edges: FlowEdge[];
  message: string;

  /** 改节点只走这里：节点或端口没了，接在上面的连线一起去掉 */
  changeNodes: (nodes: FlowNode[]) => void;
  /** 改连线只走这里：有一条不合规则，整批都不收 */
  changeEdges: (edges: FlowEdge[], message?: string) => void;

  onNodesChange: (changes: NodeChangeset<FlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<FlowEdge>) => void;
  setParams: (id: string, params: Params) => void;
  /** 用现在的图检查。replacing 是正在改接的连线 */
  check: (connection: Connection | Edge, replacing?: string) => Rejection | null;
  connect: (connection: Connection) => void;
  reject: (reason: Rejection) => void;
  removeEdge: (id: string) => void;
  reconnect: (id: string, connection: Connection) => void;
  /** 存不进文件时返回 undefined，原因在状态文字里 */
  exportText: () => string | undefined;
  importText: (text: string) => void;
};

function endsOf(connection: Connection | Edge): Endpoints {
  const { source, sourceHandle, target, targetHandle } = connection;
  return {
    source,
    sourceHandle: sourceHandle ?? '',
    target,
    targetHandle: targetHandle ?? '',
  };
}

/** 导出、导入以后，说明还缺哪些接线和参数 */
function reminder(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): string {
  const missing = findUnfinished(nodes, edges);
  return missing.length === 0 ? '' : `还有 ${missing.length} 处没完成：${missing.join('；')}。`;
}

// #region drop-dangling
/** 去掉两端的节点或端口已经不存在的连线 */
function dropDangling(edges: FlowEdge[], nodes: readonly FlowNode[]): FlowEdge[] {
  const outputs = new Set<string>();
  const inputs = new Set<string>();
  for (const node of nodes) {
    const ports = portsOf(node);
    for (const port of ports.outputs) outputs.add(JSON.stringify([node.id, port.id]));
    for (const port of ports.inputs) inputs.add(JSON.stringify([node.id, port.id]));
  }
  return edges.filter(
    (edge) =>
      outputs.has(JSON.stringify([edge.source, edge.sourceHandle])) &&
      inputs.has(JSON.stringify([edge.target, edge.targetHandle])),
  );
}

/** 按顺序重查一遍，去掉不合规则的连线 */
function keepValid(edges: FlowEdge[], nodes: readonly FlowNode[]): FlowEdge[] {
  const kept: FlowEdge[] = [];
  for (const edge of edges) if (!validateConnection(edge, nodes, kept)) kept.push(edge);
  return kept;
}
// #endregion drop-dangling

// 类型上不交出 setState：外面只能用下面的动作改图
export const flowStore: ReadonlyStore<FlowState> = createStore<FlowState>((set, get) => ({
  nodes: initialNodes,
  edges: initialEdges,
  message: '已载入差旅核对流程。',

  // #region change-nodes
  changeNodes: (nodes) =>
    set((state) => {
      const before = new Map(state.nodes.map((node) => [node.id, node.data]));
      // 编号变了的节点在 before 里找不到，也算变了
      const changed = nodes.filter((node) => before.get(node.id) !== node.data);
      // 拖动只换位置，不用每次都算端口
      if (changed.length === 0 && nodes.length === state.nodes.length) return { nodes };
      const edges = dropDangling(state.edges, nodes);
      // 换了种类，同名端口的类型和条数也可能变
      const newKind = changed.some((node) => before.get(node.id)?.kind !== node.data.kind);
      return { nodes, edges: newKind ? keepValid(edges, nodes) : edges };
    }),
  // #endregion change-nodes

  // #region change-edges
  changeEdges: (edges, message = get().message) => {
    const state = get();
    const rejected = findRejection(state.nodes, edges, state.edges);
    if (rejected) return state.reject(rejected.reason);
    set({ edges, message });
  },
  // #endregion change-edges

  onNodesChange: (changes) => get().changeNodes(changes.applyTo(get().nodes)),
  // #region changes
  onEdgesChange: (changes) => get().changeEdges(changes.applyTo(get().edges)),
  // #endregion changes

  // #region set-params
  setParams: (id, params) =>
    get().changeNodes(
      get().nodes.map((node) =>
        node.id === id && node.type === 'step' ? { ...node, data: { ...node.data, params } } : node,
      ),
    ),
  // #endregion set-params

  // #region check
  check: (connection, replacing) => {
    const { nodes, edges } = get();
    return validateConnection(endsOf(connection), nodes, edges, replacing);
  },
  // #endregion check
  connect: (connection) => {
    const { edges, changeEdges } = get();
    changeEdges([...edges, toFlowEdge(nextEdgeId(edges), endsOf(connection))], '已添加连线。');
  },
  reject: (reason) => set({ message: rejectionText[reason] }),

  // #region edge-actions
  removeEdge: (id) =>
    get().changeEdges(
      get().edges.filter((edge) => edge.id !== id),
      '已删除连线。',
    ),
  reconnect: (id, connection) =>
    get().changeEdges(
      get().edges.map((edge) =>
        edge.id === id ? { ...edge, ...toFlowEdge(id, endsOf(connection)) } : edge,
      ),
      '已改接连线。',
    ),
  // #endregion edge-actions

  // #region file-actions
  exportText: () => {
    const { nodes, edges } = get();
    const result = writeDocument(nodes, edges);
    if (!result.ok) {
      set({ message: `导出失败。${result.message}` });
      return undefined;
    }
    const count = `${nodes.length} 个节点、${edges.length} 条连线`;
    set({ message: `已导出 ${count}。${reminder(nodes, edges)}` });
    return result.text;
  },
  importText: (text) => {
    const result = readDocument(text);
    if (!result.ok) return set({ message: `导入失败，画布没有变。${result.message}` });
    // readDocument 已经用同一套规则查过整份文件
    const { nodes, edges } = result;
    const count = `${nodes.length} 个节点、${edges.length} 条连线`;
    set({ nodes, edges, message: `已导入 ${count}。${reminder(nodes, edges)}` });
  },
  // #endregion file-actions
}));
