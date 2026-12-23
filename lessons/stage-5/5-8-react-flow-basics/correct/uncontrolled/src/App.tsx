import { useRef, type KeyboardEvent } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type XYPosition,
} from '@xyflow/react';
import { remember, ui, type Graph } from './history.ts';
import { initialEdges, initialNodes } from './initialFlow.ts';
import { Sidebar } from './Sidebar.tsx';
import { useStore } from './store.ts';

const deleteKeys = ['Backspace', 'Delete'];

function Editor() {
  const flow = useReactFlow();
  const canvas = useRef<HTMLDivElement>(null);
  const beforeConnect = useRef<Graph>({ nodes: [], edges: [] });
  const nextNote = useRef(1);
  const { placing, saved, past, future } = useStore(ui, (state) => state);
  const graph = () => ({ nodes: flow.getNodes(), edges: flow.getEdges() });

  function go(from: 'past' | 'future', to: 'past' | 'future') {
    const target = ui.getState()[from].at(-1);
    if (!target) return;
    const now = graph();
    ui.setState((state) => ({ [from]: state[from].slice(0, -1), [to]: [...state[to], now] }));
    flow.setNodes(target.nodes);
    flow.setEdges(target.edges);
  }

  function place(clientPosition: XYPosition) {
    if (!ui.getState().placing) return;
    remember(graph());
    flow.addNodes({
      id: `note-${nextNote.current++}`,
      data: { label: '核对备注' },
      position: flow.screenToFlowPosition(clientPosition),
    });
    ui.setState({ placing: false });
  }

  function onKeyDownCapture(event: KeyboardEvent) {
    if (event.key.startsWith('Arrow') && flow.getNodes().some((node) => node.selected))
      remember(graph());
  }

  return (
    <section className="editor" aria-label="工作流编辑器">
      <div className="toolbar">
        <button type="button" onClick={() => ui.setState({ placing: !placing })}>
          {placing ? '取消放置' : '添加备注'}
        </button>
        <button type="button" disabled={past.length === 0} onClick={() => go('past', 'future')}>
          撤销
        </button>
        <button type="button" disabled={future.length === 0} onClick={() => go('future', 'past')}>
          重做
        </button>
        <button
          type="button"
          onClick={() => ui.setState({ saved: flow.toObject(), status: '已保存当前草稿' })}
        >
          保存快照
        </button>
        <button
          type="button"
          disabled={!saved}
          onClick={() => {
            remember(graph());
            flow.setNodes(saved!.nodes.map((node) => ({ ...node, selected: false })));
            flow.setEdges(saved!.edges.map((edge) => ({ ...edge, selected: false })));
            void flow.setViewport(saved!.viewport);
            ui.setState({ status: '已恢复保存的草稿', placing: false });
          }}
        >
          恢复快照
        </button>
        <label className="flow-name">
          流程名称
          <input defaultValue="差旅制度核对" />
        </label>
      </div>
      {placing && (
        <button
          type="button"
          onClick={() => {
            const rect = canvas.current!.getBoundingClientRect();
            place({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
          }}
        >
          放在画布中央
        </button>
      )}
      <div className="canvas" ref={canvas} onKeyDownCapture={onKeyDownCapture}>
        <ReactFlow
          defaultNodes={initialNodes}
          defaultEdges={initialEdges}
          onNodeDragStart={() => remember(graph())}
          onConnectStart={() => {
            beforeConnect.current = graph();
          }}
          // 非受控时画布先加上连线，再调用 onConnect
          onConnect={({ source, target }) => {
            const { edges } = beforeConnect.current;
            if (!edges.some((edge) => edge.source === source && edge.target === target))
              remember(beforeConnect.current);
          }}
          onBeforeDelete={({ nodes, edges }) => {
            if (nodes.length + edges.length > 0) remember(graph());
            return Promise.resolve(true);
          }}
          onPaneClick={(event) => place({ x: event.clientX, y: event.clientY })}
          zoomOnDoubleClick={false}
          zoomOnScroll={false}
          deleteKeyCode={deleteKeys}
          ariaLabelConfig={{
            'controls.zoomIn.ariaLabel': '放大',
            'controls.zoomOut.ariaLabel': '缩小',
          }}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </section>
  );
}

export function App() {
  return (
    <main className="workbench">
      <h1>差旅制度核对</h1>
      <ReactFlowProvider>
        <div className="workspace">
          <Editor />
          <Sidebar />
        </div>
      </ReactFlowProvider>
    </main>
  );
}
