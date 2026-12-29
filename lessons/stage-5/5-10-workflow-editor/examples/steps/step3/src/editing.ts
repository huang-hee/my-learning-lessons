import type { Connection, Edge, EdgeChangeset, NodeChangeset } from '@xyflow/react';
import { insertCopy, pickSelected, unselect } from './clip.ts';
import { readDocument, writeDocument } from './document.ts';
import type { FlowState } from './flowStore.ts';
import { emptyHistory, record, redo, undo, type History, type Step } from './history.ts';
import { arrange, boxOf, freeShift } from './layout.ts';
import {
  findProblems,
  findRejection,
  rejectionText,
  settleEdges,
  validateConnection,
  type Rejection,
} from './rules.ts';
import type { SetState } from './store.ts';
import {
  createStep,
  nextEdgeId,
  nextNodeId,
  steps,
  toFlowEdge,
  type Endpoints,
  type FlowEdge,
  type FlowNode,
  type Graph,
  type Params,
  type StepKind,
} from './workflow.ts';

export type Editing = Graph & {
  history: History;
  /** 节点编号 → 它还缺什么 */
  problems: ReadonlyMap<string, readonly string[]>;
  message: string;

  /** 改图只走这里。key 相同、挨得近的几次改动合并成一步 */
  change: (next: Partial<Graph>, options?: { key?: string; message?: string }) => void;

  onNodesChange: (changes: NodeChangeset<FlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<FlowEdge>) => void;
  onBeforeDelete: (items: Graph) => Promise<boolean>;
  /** typing 是正在打字的那个输入框，不是打字就不写 */
  setParams: (id: string, params: Params, typing?: string) => void;
  addStep: (kind: StepKind) => void;

  check: (connection: Connection | Edge, replacing?: string) => Rejection | null;
  connect: (connection: Connection) => void;
  reject: (reason: Rejection) => void;
  removeEdge: (id: string) => void;
  reconnect: (id: string, connection: Connection) => void;

  undo: () => void;
  redo: () => void;
  selectAll: () => void;
  /** 选中的部分写成文字，什么都没选中时返回 undefined */
  copy: () => string | undefined;
  paste: (text: string) => void;
  duplicate: () => void;
  removeSelected: () => void;
  layout: () => void;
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

const graphOf = ({ nodes, edges }: Graph): Graph => ({ nodes, edges });

export function createEditing(set: SetState<FlowState>, get: () => FlowState): Editing {
  // #region go-body
  /** 撤销和重做：图和历史一起换掉 */
  function go(step: Step | undefined, message: string) {
    if (!step) return;
    const { graph, history } = step;
    set({ ...graph, history, problems: findProblems(graph.nodes, graph.edges), message });
  }
  // #endregion go-body

  return {
    nodes: [],
    edges: [],
    history: emptyHistory,
    problems: new Map(),
    message: '正在打开。',

    // #region change
    change: (next, { key, message } = {}) => {
      const state = get();
      const before = graphOf(state);
      const nodes = next.nodes ?? before.nodes;
      // 节点或端口没了，接在上面的连线一起去掉
      const edges = settleEdges(next.edges ?? before.edges, nodes, before.nodes);
      const rejected = findRejection(nodes, edges, before.edges);
      if (rejected) return state.reject(rejected.reason);

      const moving = edges === before.edges && !dataChanged(before.nodes, nodes);
      set({
        nodes,
        edges,
        history: record(state.history, before, { nodes, edges }, key),
        // 拖动只换位置，不用每次都重新找问题
        problems: moving ? state.problems : findProblems(nodes, edges),
        message: message ?? state.message,
      });
    },
    // #endregion change

    // #region canvas-changes
    onNodesChange: (changes) => {
      const moved = changes.getByType('position').map(({ id }) => id);
      const key = moved.length > 0 ? `move ${moved.toSorted().join()}` : undefined;
      get().change({ nodes: changes.applyTo(get().nodes) }, { key });
    },
    onEdgesChange: (changes) => get().change({ edges: changes.applyTo(get().edges) }),
    // 画布会先报连线、再报节点，分两次。这里一次删完，再告诉画布不用它删
    onBeforeDelete: ({ nodes, edges }) => {
      const [nodeIds, edgeIds] = [nodes, edges].map((items) => new Set(items.map(({ id }) => id)));
      get().change(
        {
          nodes: get().nodes.filter(({ id }) => !nodeIds!.has(id)),
          edges: get().edges.filter(({ id }) => !edgeIds!.has(id)),
        },
        { message: nodes.length > 0 ? `已删除 ${nodes.length} 个步骤。` : '已删除连线。' },
      );
      return Promise.resolve(false);
    },
    // #endregion canvas-changes

    // #region set-params
    setParams: (id, params, typing) =>
      get().change(
        {
          nodes: get().nodes.map((node) =>
            node.id === id && node.type === 'step'
              ? { ...node, data: { ...node.data, params } }
              : node,
          ),
        },
        { key: typing && `type ${id} ${typing}` },
      ),
    // #endregion set-params
    addStep: (kind) => {
      const { nodes, change } = get();
      const id = nextNodeId(kind, new Set(nodes.map((node) => node.id)));
      const step = createStep(id, kind, { x: 0, y: 0 });
      const position = { x: 0, y: freeShift([boxOf(step)], nodes.map(boxOf)) };
      const message = `已添加「${steps[kind].label}」。`;
      change(
        { nodes: [...nodes.map(unselect), { ...step, position, selected: true }] },
        { message },
      );
    },

    check: (connection, replacing) => {
      const { nodes, edges } = get();
      return validateConnection(endsOf(connection), nodes, edges, replacing);
    },
    connect: (connection) => {
      const { edges, change } = get();
      const added = toFlowEdge(nextEdgeId(edges), endsOf(connection));
      change({ edges: [...edges, added] }, { message: '已添加连线。' });
    },
    reject: (reason) => set({ message: rejectionText[reason] }),
    removeEdge: (id) =>
      get().change(
        { edges: get().edges.filter((edge) => edge.id !== id) },
        { message: '已删除连线。' },
      ),
    reconnect: (id, connection) => {
      const change = toFlowEdge(id, endsOf(connection));
      const edges = get().edges.map((edge) => (edge.id === id ? { ...edge, ...change } : edge));
      get().change({ edges }, { message: '已改接连线。' });
    },

    // #region undo-actions
    undo: () => go(undo(get().history, graphOf(get())), '已撤销一步。'),
    redo: () => go(redo(get().history, graphOf(get())), '已重做一步。'),
    // #endregion undo-actions

    // #region clip-actions
    selectAll: () =>
      get().change({
        nodes: get().nodes.map((node) => (node.selected ? node : { ...node, selected: true })),
      }),
    copy: () => {
      const picked = pickSelected(graphOf(get()));
      if (picked.nodes.length === 0) return undefined;
      const written = writeDocument(picked.nodes, picked.edges);
      if (!written.ok) {
        set({ message: `没有复制。${written.message}` });
        return undefined;
      }
      set({ message: `已复制 ${picked.nodes.length} 个步骤。` });
      return written.text;
    },
    paste: (text) => {
      const read = readDocument(text);
      if (!read.ok) return set({ message: `没有粘贴，画布没有变。${read.message}` });
      const message = `已粘贴 ${read.nodes.length} 个步骤。`;
      get().change(insertCopy(graphOf(read), graphOf(get())), { message });
    },
    duplicate: () => {
      const picked = pickSelected(graphOf(get()));
      if (picked.nodes.length === 0) return set({ message: '先选中要复制的步骤。' });
      const message = `已复制 ${picked.nodes.length} 个步骤。`;
      get().change(insertCopy(picked, graphOf(get())), { message });
    },
    removeSelected: () =>
      get().change({
        nodes: get().nodes.filter((node) => !node.selected),
        edges: get().edges.filter((edge) => !edge.selected),
      }),
    // #endregion clip-actions

    // #region layout-action
    layout: () => get().change({ nodes: arrange(graphOf(get())) }, { message: '已重新排列。' }),
    // #endregion layout-action
  };
}

function dataChanged(before: readonly FlowNode[], after: readonly FlowNode[]): boolean {
  return (
    before.length !== after.length ||
    after.some((node, index) => node.data !== before[index]!.data || node.id !== before[index]!.id)
  );
}
