import { useMemo, useReducer, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import { edit, start } from './history.ts';
import { duplicate, layout } from './operations.ts';
import { parse, serialize } from './storage.ts';
import {
  checkLink,
  initial,
  nextId,
  steps,
  type Link,
  type Point,
  type StepKind,
  type Workflow,
} from './workflow.ts';
import './styles.css';

type CardNode = Node<{ kind: StepKind }, 'step'>;
type Measurement = { kind: StepKind; dimensions: NonNullable<CardNode['measured']> };
const storageKey = 'mll:5.10:workflow';
const kinds = Object.keys(steps) as StepKind[];

function StepCard({ data, selected }: NodeProps<CardNode>) {
  const step = steps[data.kind];
  return (
    <div className="step-card" data-kind={data.kind} data-selected={selected}>
      {step.input && <Handle id={step.input} type="target" position={Position.Left} />}
      <span className="step-icon" aria-hidden="true">
        {{ policy: '据', region: '区', amount: '¥', draft: '稿' }[data.kind]}
      </span>
      <span className="step-copy">
        <strong>{step.label}</strong>
        <small>{step.detail}</small>
      </span>
      {step.output && <Handle id={step.output} type="source" position={Position.Right} />}
    </div>
  );
}

const nodeTypes = { step: StepCard };
const canvasLabels = {
  'controls.zoomIn.ariaLabel': '放大画布',
  'controls.zoomOut.ariaLabel': '缩小画布',
  'controls.fitView.ariaLabel': '适应画布',
};
const defaultEdgeOptions = {
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed },
};

function updateSelection<T extends { id: string; selected: boolean }>(
  previous: ReadonlySet<string>,
  changes: readonly T[],
): ReadonlySet<string> {
  const ids = new Set(previous);
  for (const { id, selected } of changes) {
    if (selected) ids.add(id);
    else ids.delete(id);
  }
  return ids;
}

function connectionFields(connection: Connection | Edge): Omit<Link, 'id'> {
  return {
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle ?? '',
    targetHandle: connection.targetHandle ?? '',
  };
}

export function App() {
  const [state, dispatch] = useReducer(edit, initial, start);
  const [selectedNodes, selectNodes] = useState<ReadonlySet<string>>(new Set());
  const [selectedEdges, selectEdges] = useState<ReadonlySet<string>>(new Set());
  const [measurements, setMeasurements] = useState<ReadonlyMap<string, Measurement>>(new Map());
  const [kind, setKind] = useState<StepKind>('region');
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('本地教学工作流');
  const graph = state.present;
  const dragging = Boolean(state.dragStart);
  const nodeSelection = graph.nodes.filter((node) => selectedNodes.has(node.id));
  const edgeSelection = graph.edges.filter((edge) => selectedEdges.has(edge.id));

  const nodes = useMemo<CardNode[]>(
    () =>
      graph.nodes.map((node) => {
        const measurement = measurements.get(node.id);
        return {
          id: node.id,
          type: 'step',
          position: node.position,
          data: { kind: node.kind },
          selected: selectedNodes.has(node.id),
          ariaLabel: steps[node.kind].label,
          measured: measurement?.kind === node.kind ? measurement.dimensions : undefined,
        };
      }),
    [graph.nodes, measurements, selectedNodes],
  );

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => ({
        ...edge,
        selected: selectedEdges.has(edge.id),
        ariaLabel: `${edge.sourceHandle === 'citation' ? '条款引用' : '核对结论'}连线`,
      })),
    [graph.edges, selectedEdges],
  );

  function apply(update: (workflow: Workflow) => Workflow) {
    dispatch({ type: 'commit', update });
  }

  // #region canvas-events
  const onNodesChange: OnNodesChange<CardNode> = (changes) => {
    const dimensionChanges = changes.getByType('dimensions');
    if (dimensionChanges.length > 0) {
      const kindsById = new Map(graph.nodes.map((node) => [node.id, node.kind]));
      setMeasurements((previous) => {
        const next = new Map([...previous].filter(([id]) => kindsById.has(id)));
        for (const { id, dimensions } of dimensionChanges) {
          const kind = kindsById.get(id);
          if (kind && dimensions) next.set(id, { kind, dimensions });
        }
        return next;
      });
    }
    const positions = new Map<string, Point>();
    const selection = changes.getByType('select');
    if (selection.length > 0) selectNodes((previous) => updateSelection(previous, selection));
    const positionChanges = changes.getByType('position');
    for (const change of positionChanges) {
      if (change.position) positions.set(change.id, change.position);
    }
    if (positions.size > 0) dispatch({ type: 'positions', positions });
    if (positionChanges.some((change) => change.dragging === false)) {
      dispatch({ type: 'endDrag' });
    }
  };

  const onEdgesChange: OnEdgesChange = (changes) => {
    const selection = changes.getByType('select');
    if (selection.length > 0) selectEdges((previous) => updateSelection(previous, selection));
  };
  // #endregion canvas-events

  function onConnect(connection: Connection) {
    const fields = connectionFields(connection);
    apply((current) => {
      if (checkLink(current, fields)) return current;
      const id = nextId(new Set(current.edges.map((edge) => edge.id)), 'link');
      return { ...current, edges: [...current.edges, { id, ...fields }] };
    });
  }

  function navigateHistory(type: 'undo' | 'redo') {
    dispatch({ type });
    selectNodes(new Set());
    selectEdges(new Set());
  }

  function addStep() {
    apply((current) => {
      const id = nextId(new Set(current.nodes.map((node) => node.id)), 'step');
      const position = {
        x: 0,
        y: Math.max(0, ...current.nodes.map((node) => node.position.y)) + 100,
      };
      return { ...current, nodes: [...current.nodes, { id, kind, position }] };
    });
    setMessage(`已添加「${steps[kind].label}」。`);
  }

  function removeSelected() {
    apply((current) => ({
      nodes: current.nodes.filter((node) => !selectedNodes.has(node.id)),
      edges: current.edges.filter(
        (edge) =>
          !selectedEdges.has(edge.id) &&
          !selectedNodes.has(edge.source) &&
          !selectedNodes.has(edge.target),
      ),
    }));
    selectNodes(new Set());
    selectEdges(new Set());
    setMessage('已移除所选内容。');
  }

  function copySelected() {
    apply((current) => duplicate(current, selectedNodes));
    setMessage(`已复制 ${nodeSelection.length} 个节点及其内部连线。`);
  }

  function arrange() {
    apply(layout);
    setMessage('已按依赖顺序整理节点。');
  }

  // #region persistence
  function save() {
    try {
      localStorage.setItem(storageKey, serialize(graph));
      setMessage('已保存到当前浏览器。');
    } catch {
      setMessage('保存失败，浏览器无法写入本地存储。');
    }
  }

  function applyDocument(raw: string) {
    const result = parse(raw);
    if (!result.ok) {
      setMessage(`载入失败。${result.reason}`);
      return;
    }
    apply(() => result.graph);
    selectNodes(new Set());
    selectEdges(new Set());
    setMessage('已载入工作流，可以撤销本次替换。');
  }

  function load() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) setMessage('当前浏览器没有已保存的工作流。');
      else applyDocument(raw);
    } catch {
      setMessage('载入失败，浏览器无法读取本地存储。');
    }
  }
  // #endregion persistence

  return (
    <main className="workspace">
      <header className="page-heading">
        <div>
          <p className="breadcrumb">Agent 工作台 / 工作流</p>
          <h1>差旅制度核对</h1>
          <p className="context">差旅制度库 · expense-policy · 第 2 版 · 住宿报销上限 ¥650／晚</p>
        </div>
        <div className="document-actions">
          <button disabled={dragging} onClick={load}>
            载入本地
          </button>
          <button className="primary" disabled={dragging} onClick={save}>
            保存到本地
          </button>
        </div>
      </header>

      <section className="editor" aria-label="工作流编辑器">
        <div className="toolbar" role="group" aria-label="编辑操作">
          <button disabled={dragging || !state.past.length} onClick={() => navigateHistory('undo')}>
            撤销
          </button>
          <button
            disabled={dragging || !state.future.length}
            onClick={() => navigateHistory('redo')}
          >
            重做
          </button>
          <span className="divider" />
          <button disabled={dragging || !nodeSelection.length} onClick={copySelected}>
            复制子图
          </button>
          <button
            disabled={dragging || (!nodeSelection.length && !edgeSelection.length)}
            onClick={removeSelected}
          >
            移除选中
          </button>
          <button disabled={dragging || !graph.nodes.length} onClick={arrange}>
            自动布局
          </button>
        </div>

        <div className="editor-body">
          <div className="canvas" aria-label="流程画布">
            {/* #region render-flow */}
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              ariaLabelConfig={canvasLabels}
              defaultEdgeOptions={defaultEdgeOptions}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeDragStart={() => dispatch({ type: 'beginDrag' })}
              onNodeDragStop={() => dispatch({ type: 'endDrag' })}
              onConnect={onConnect}
              isValidConnection={(connection) => !checkLink(graph, connectionFields(connection))}
              deleteKeyCode={null}
              edgesReconnectable={false}
              minZoom={0.25}
              fitView
            >
              <Background gap={18} color="#cbd6de" />
              <Controls showInteractive={false} aria-label="画布缩放" />
            </ReactFlow>
            {/* #endregion render-flow */}
            {graph.nodes.length === 0 && <p className="empty-canvas">从节点列表添加一个步骤。</p>}
          </div>

          <aside className="sidebar" aria-label="节点与快照">
            <section>
              <h2>流程节点</h2>
              <label className="add-step">
                <span className="sr-only">节点类型</span>
                <select value={kind} onChange={(event) => setKind(event.target.value as StepKind)}>
                  {kinds.map((value) => (
                    <option key={value} value={value}>
                      {steps[value].label}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={dragging} onClick={addStep}>
                添加节点
              </button>
              <ul className="node-list">
                {graph.nodes.map((node) => (
                  <li key={node.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selectedNodes.has(node.id)}
                        disabled={dragging}
                        onChange={(event) => {
                          const selected = event.target.checked;
                          selectNodes((previous) =>
                            updateSelection(previous, [{ id: node.id, selected }]),
                          );
                        }}
                      />
                      <span>
                        {steps[node.kind].label}
                        <small>{node.id}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
            <details>
              <summary>JSON 快照</summary>
              <label htmlFor="snapshot">工作流 JSON</label>
              <textarea
                id="snapshot"
                spellCheck={false}
                rows={5}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="snapshot-actions">
                <button disabled={dragging} onClick={() => setDraft(serialize(graph))}>
                  生成 JSON
                </button>
                <button disabled={dragging || !draft.trim()} onClick={() => applyDocument(draft)}>
                  应用 JSON
                </button>
              </div>
            </details>
          </aside>
        </div>

        <footer className="status-bar">
          <span role="status">{message}</span>
          <span className="counts">
            {graph.nodes.length} 节点 · {graph.edges.length} 连线 · 已选 {nodeSelection.length}
          </span>
        </footer>
      </section>
    </main>
  );
}
