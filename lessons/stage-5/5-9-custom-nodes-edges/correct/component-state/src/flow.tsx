import { createContext, use, useState, type ReactNode } from 'react';
import { EdgeChangeset, type Connection, type Edge, type NodeChangeset } from '@xyflow/react';
import { readDocument, writeDocument } from './document.ts';
import { findUnfinished, rejectionText, validateConnection, type Rejection } from './rules.ts';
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

  onNodesChange: (changes: NodeChangeset<FlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<FlowEdge>) => void;
  setParams: (id: string, params: Params) => void;
  /** 用现在的图检查。replacing 是正在改接的连线 */
  check: (connection: Connection | Edge, replacing?: string) => Rejection | null;
  connect: (connection: Connection) => void;
  reject: (reason: Rejection) => void;
  removeEdge: (id: string) => void;
  reconnect: (id: string, connection: Connection) => void;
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

type Graph = Pick<FlowState, 'nodes' | 'edges' | 'message'>;
type Actions = Omit<FlowState, keyof Graph>;

const initialGraph: Graph = {
  nodes: initialNodes,
  edges: initialEdges,
  message: '已载入差旅核对流程。',
};

function createActions(show: (graph: Graph) => void): Actions {
  // 事件里要读到上一次修改后的图，不能等下一次渲染，所以交给 state 的图在这里也留一份
  let latest = initialGraph;
  const get = () => latest;
  const set = (next: Partial<Graph> | ((state: Graph) => Partial<Graph>)) => {
    latest = { ...latest, ...(typeof next === 'function' ? next(latest) : next) };
    show(latest);
  };
  const actions: Actions = {
    // 节点有增减、换了编号或内容，连线从头重查一遍
    onNodesChange: (changes) =>
      set((state) => {
        const nodes = changes.applyTo(state.nodes);
        const moved = changes
          .toArray()
          .every(({ type }) => type === 'position' || type === 'dimensions' || type === 'select');
        if (moved) return { nodes };
        const edges: FlowEdge[] = [];
        for (const edge of state.edges)
          if (validateConnection(edge, nodes, edges) === null) edges.push(edge);
        return { nodes, edges };
      }),
    // 画布只负责选中和删除，加线、改端点一律不收
    onEdgesChange: (changes) => {
      const own = changes
        .toArray()
        .filter((change) => change.type === 'select' || change.type === 'remove');
      set(({ edges }) => ({ edges: new EdgeChangeset<FlowEdge>(own).applyTo(edges) }));
    },

    setParams: (id, params) =>
      set((state) => {
        const nodes = state.nodes.map((node) =>
          node.id === id && node.type === 'step'
            ? { ...node, data: { ...node.data, params } }
            : node,
        );
        const changed = nodes.find((node) => node.id === id);
        if (!changed) return {};
        const outputs = new Set(portsOf(changed).outputs.map((port) => port.id));
        const edges = state.edges.filter(
          (edge) => edge.source !== id || outputs.has(edge.sourceHandle),
        );
        return edges.length === state.edges.length ? { nodes } : { nodes, edges };
      }),

    check: (connection, replacing) => {
      const { nodes, edges } = get();
      return validateConnection(endsOf(connection), nodes, edges, replacing);
    },
    connect: (connection) => {
      const error = actions.check(connection);
      if (error) return actions.reject(error);
      set(({ edges }) => ({
        edges: [...edges, toFlowEdge(nextEdgeId(edges), endsOf(connection))],
        message: '已添加连线。',
      }));
    },
    reject: (reason) => set({ message: rejectionText[reason] }),

    removeEdge: (id) =>
      set(({ edges }) => ({
        edges: edges.filter((edge) => edge.id !== id),
        message: '已删除连线。',
      })),
    reconnect: (id, connection) => {
      const error = actions.check(connection, id);
      if (error) return actions.reject(error);
      set(({ edges }) => ({
        edges: edges.map((edge) =>
          edge.id === id ? { ...edge, ...toFlowEdge(id, endsOf(connection)) } : edge,
        ),
        message: '已改接连线。',
      }));
    },

    exportText: () => {
      const { nodes, edges } = get();
      const file = writeDocument(nodes, edges);
      if (!file.ok) {
        set({ message: `导出失败。${file.message}` });
        return undefined;
      }
      const count = `${nodes.length} 个节点、${edges.length} 条连线`;
      set({ message: `已导出 ${count}。${reminder(nodes, edges)}` });
      return file.text;
    },
    importText: (text) => {
      const result = readDocument(text);
      if (!result.ok) return set({ message: `导入失败，画布没有变。${result.message}` });
      const { nodes, edges } = result;
      const count = `${nodes.length} 个节点、${edges.length} 条连线`;
      set({ nodes, edges, message: `已导入 ${count}。${reminder(nodes, edges)}` });
    },
  };
  return actions;
}

const GraphContext = createContext<Graph | null>(null);
const ActionsContext = createContext<Actions | null>(null);

export const useGraph = () => use(GraphContext)!;
export const useActions = () => use(ActionsContext)!;

export function FlowProvider({ children }: { children: ReactNode }) {
  const [graph, setGraph] = useState(initialGraph);
  // 整个生命周期只有一套操作，只取操作的组件不会因为图变了重新渲染
  const [actions] = useState(() => createActions(setGraph));
  return (
    <ActionsContext value={actions}>
      <GraphContext value={graph}>{children}</GraphContext>
    </ActionsContext>
  );
}
