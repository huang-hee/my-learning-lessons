import type { Connection, Edge, EdgeChangeset, NodeChangeset } from '@xyflow/react';
import { readDocument, writeDocument } from './document.ts';
import { findUnfinished, rejectionText, validateConnection, type Rejection } from './rules.ts';
import { createStore, type ReadonlyStore } from './store.ts';
import {
  initialEdges,
  initialNodes,
  nextEdgeId,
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

// 类型上不交出 setState：外面只能用下面的动作改图
export const flowStore: ReadonlyStore<FlowState> = createStore<FlowState>((set, get) => ({
  nodes: initialNodes,
  edges: initialEdges,
  message: '已载入差旅核对流程。',

  // 第 1 步：端口没了，接在上面的连线一起去掉
  changeNodes: (nodes) => set({ nodes }),

  // 第 2 步：有一条不合规则，整批都不收
  changeEdges: (edges, message = get().message) => set({ edges, message }),

  onNodesChange: (changes) => get().changeNodes(changes.applyTo(get().nodes)),
  // 第 3 步：把画布交来的变更写回 edges
  onEdgesChange: () => {},

  // 第 1 步：换掉这个节点的参数
  setParams: () => {},

  check: (connection, replacing) => {
    const { nodes, edges } = get();
    return validateConnection(endsOf(connection), nodes, edges, replacing);
  },
  connect: (connection) => {
    const { edges, changeEdges } = get();
    changeEdges([...edges, toFlowEdge(nextEdgeId(edges), endsOf(connection))], '已添加连线。');
  },
  reject: (reason) => set({ message: rejectionText[reason] }),

  // 第 3 步
  removeEdge: () => {},
  reconnect: () => {},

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
}));
