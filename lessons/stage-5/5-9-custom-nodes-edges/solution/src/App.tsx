import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  useNodesState,
  type Connection,
  type Edge,
  type OnConnectEnd,
} from '@xyflow/react';
import { useReducer } from 'react';
import { ConnectionPanel } from './ConnectionPanel.tsx';
import { nodeTypes } from './WorkflowCard.tsx';
import { importEdges } from './importEdges.ts';
import { rejectionText, validateConnection } from './rules.ts';
import { initialEdges, initialNodes, kindLabels, toEdge, type Endpoints } from './workflow.ts';

type GraphState = { edges: Edge[]; message: string };
type Action =
  | { type: 'connect'; candidate: Connection }
  | { type: 'import'; text: string }
  | { type: 'drop'; message: string };

// #region graph-update
function updateGraph(state: GraphState, action: Action): GraphState {
  if (action.type === 'drop') return { ...state, message: action.message };
  if (action.type === 'import') {
    const result = importEdges(action.text, initialNodes);
    return result.ok
      ? { edges: result.edges, message: `已导入 ${result.edges.length} 条连线。` }
      : { ...state, message: `导入失败。\n${result.message}` };
  }
  const error = validateConnection(action.candidate, initialNodes, state.edges);
  return error
    ? { ...state, message: rejectionText[error] }
    : { edges: [...state.edges, toEdge(action.candidate)], message: '已添加连线。' };
}

// #endregion graph-update

const edgeDefaults = {
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed, color: '#147b75' },
  style: { stroke: '#147b75', strokeWidth: 2 },
};
const fitOptions = { padding: 0.12 };

function portName(edge: Endpoints, end: 'source' | 'target') {
  const node = initialNodes.find(({ id }) => id === edge[end]);
  const handle = end === 'source' ? edge.sourceHandle : edge.targetHandle;
  const port = node?.data.ports.find(({ id }) => id === handle);
  return node && port ? `${node.data.title} · ${port.label}` : `${edge[end]} · ${handle ?? '?'}`;
}

export function App() {
  const [nodes, , onNodesChange] = useNodesState(initialNodes);
  const [graph, dispatch] = useReducer(updateGraph, {
    edges: initialEdges,
    message: '已载入差旅核对流程。',
  });

  function connect(candidate: Connection) {
    dispatch({ type: 'connect', candidate });
  }

  function drop(...[, state]: Parameters<OnConnectEnd>) {
    if (state.isValid || !state.fromNode || !state.toNode) return;
    const candidate = {
      source: state.fromNode.id,
      sourceHandle: state.fromHandle?.id,
      target: state.toNode.id,
      targetHandle: state.toHandle?.id,
    };
    const error = validateConnection(candidate, initialNodes, graph.edges);
    if (error) dispatch({ type: 'drop', message: rejectionText[error] });
  }

  return (
    <main className="workbench">
      <header className="page-header">
        <h1>差旅制度核对</h1>
        <p>搭建住宿费用核对流程，先接通制度条款和核对结论，再交给通知草稿。</p>
      </header>
      <div className="workspace">
        <section className="sheet" aria-labelledby="canvas-title">
          <header className="sheet-heading">
            <div>
              <h2 id="canvas-title">流程画布</h2>
              <p>从右侧输出端口拖到左侧输入端口。</p>
            </div>
            <span>{graph.edges.length} 条连线</span>
          </header>
          <div className="workflow-canvas">
            <ReactFlow
              nodes={nodes}
              edges={graph.edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              defaultEdgeOptions={edgeDefaults}
              isValidConnection={(candidate) =>
                validateConnection(candidate, initialNodes, graph.edges) === null
              }
              onConnect={connect}
              onConnectEnd={drop}
              edgesReconnectable={false}
              connectOnClick={false}
              deleteKeyCode={null}
              fitView
              fitViewOptions={fitOptions}
              minZoom={0.15}
            >
              <Background gap={22} color="#c9d8df" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          <div className="canvas-footer">
            <div className="legend">
              <span data-kind="citation">{kindLabels.citation}</span>
              <span data-kind="decision">{kindLabels.decision}</span>
            </div>
            <p role="status">{graph.message}</p>
          </div>
          <details className="edge-list">
            <summary>查看当前端口连线</summary>
            <ul aria-label="当前连线">
              {graph.edges.map((edge) => (
                <li key={edge.id}>
                  {portName(edge, 'source')} → {portName(edge, 'target')}
                </li>
              ))}
            </ul>
          </details>
        </section>
        <ConnectionPanel
          onConnect={connect}
          onImport={(text) => dispatch({ type: 'import', text })}
        />
      </div>
    </main>
  );
}
