import { memo, useCallback, useRef, useState } from 'react';
import {
  addEdge,
  ReactFlowProvider,
  type Edge,
  type Node,
  type OnBeforeDelete,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react';
import { Canvas, PlacementHint } from './Canvas.tsx';
import { initialEdges, initialNodes, initialViewport } from './initialFlow.ts';
import { Sidebar } from './Sidebar.tsx';

type Graph = { nodes: Node[]; edges: Edge[] };
const start: Graph = { nodes: initialNodes, edges: initialEdges };

const Toolbar = memo(function Toolbar(props: {
  placing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  saved: boolean;
  onToggle: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onRestore: () => void;
}) {
  return (
    <div className="toolbar">
      <button type="button" aria-pressed={props.placing} onClick={props.onToggle}>
        {props.placing ? '取消放置' : '添加备注'}
      </button>
      <button type="button" onClick={props.onUndo} disabled={!props.canUndo}>
        撤销
      </button>
      <button type="button" onClick={props.onRedo} disabled={!props.canRedo}>
        重做
      </button>
      <button type="button" onClick={props.onSave}>
        保存快照
      </button>
      <button type="button" onClick={props.onRestore} disabled={!props.saved}>
        恢复快照
      </button>
      <label className="flow-name">
        流程名称
        <input defaultValue="差旅制度核对" />
      </label>
    </div>
  );
});

export function App() {
  const [graph, setGraph] = useState(start);
  const [viewport, setViewport] = useState(initialViewport);
  const [past, setPast] = useState<Graph[]>([]);
  const [future, setFuture] = useState<Graph[]>([]);
  const [placing, setPlacing] = useState(false);
  const [saved, setSaved] = useState<Graph & { viewport: typeof viewport }>();
  const [status, setStatus] = useState('尚未保存快照');
  const nextNote = useRef(1);
  // 事件里要读最新的图：同一次鼠标移动会连着来两批变更，中间没有重新渲染
  const latest = useRef(start);

  const show = useCallback((next: Graph) => {
    latest.current = next;
    setGraph(next);
  }, []);
  const record = useCallback(() => {
    const before = latest.current;
    setPast((list) => [...list, before]);
    setFuture([]);
  }, []);

  const onNodesChange: OnNodesChange<Node> = useCallback(
    (changes) => {
      const { nodes, edges } = latest.current;
      const moving = changes.getByType('position').length > 0;
      if (moving && !nodes.some((node) => node.dragging)) record();
      show({ nodes: changes.applyTo(nodes), edges });
    },
    [record, show],
  );
  const onEdgesChange: OnEdgesChange<Edge> = useCallback(
    (changes) => show({ ...latest.current, edges: changes.applyTo(latest.current.edges) }),
    [show],
  );
  const onConnect: OnConnect = useCallback(
    (connection) => {
      const edges = addEdge(connection, latest.current.edges);
      if (edges === latest.current.edges) return;
      record();
      show({ ...latest.current, edges });
    },
    [record, show],
  );
  const onBeforeDelete: OnBeforeDelete = useCallback(
    ({ nodes, edges }) => {
      if (nodes.length + edges.length > 0) record();
      return Promise.resolve(true);
    },
    [record],
  );

  const placeNote = (position: XYPosition) => {
    if (!placing) return;
    record();
    const note: Node = { id: `note-${nextNote.current++}`, data: { label: '核对备注' }, position };
    show({ ...latest.current, nodes: [...latest.current.nodes, note] });
    setPlacing(false);
  };

  const step = (from: Graph[], setFrom: typeof setPast, setTo: typeof setPast) => {
    const target = from.at(-1);
    if (!target) return;
    const now = latest.current;
    setFrom((list) => list.slice(0, -1));
    setTo((list) => [...list, now]);
    show(target);
  };

  const selected = graph.nodes.filter((node) => node.selected).length;

  return (
    <main className="workbench">
      <header className="heading">
        <h1>差旅制度核对</h1>
      </header>
      <ReactFlowProvider>
        <div className="workspace">
          <section className="editor" aria-label="工作流编辑器">
            <Toolbar
              placing={placing}
              canUndo={past.length > 0}
              canRedo={future.length > 0}
              saved={saved !== undefined}
              onToggle={() => setPlacing((now) => !now)}
              onUndo={() => step(past, setPast, setFuture)}
              onRedo={() => step(future, setFuture, setPast)}
              onSave={() => {
                setSaved({
                  nodes: graph.nodes.map((node) => {
                    const kept = { ...node };
                    delete kept.selected;
                    delete kept.dragging;
                    delete kept.measured;
                    return kept;
                  }),
                  edges: graph.edges.map((edge) => {
                    const kept = { ...edge };
                    delete kept.selected;
                    return kept;
                  }),
                  viewport,
                });
                setStatus('已保存当前草稿');
              }}
              onRestore={() => {
                if (!saved) return;
                record();
                show({ nodes: saved.nodes, edges: saved.edges });
                setViewport(saved.viewport);
                setPlacing(false);
                setStatus('已恢复保存的草稿');
              }}
            />
            {placing && <PlacementHint onPlace={placeNote} />}
            <Canvas
              nodes={graph.nodes}
              edges={graph.edges}
              viewport={viewport}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onViewportChange={setViewport}
              onConnect={onConnect}
              onBeforeDelete={onBeforeDelete}
              onPlace={placeNote}
            />
          </section>
          <Sidebar
            nodeCount={graph.nodes.length}
            selectedCount={selected}
            edges={graph.edges}
            viewport={viewport}
            status={status}
          />
        </div>
      </ReactFlowProvider>
    </main>
  );
}
