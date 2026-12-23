// 把画布交出来的每一批变更记成一行文字。操作画布的脚本是 dev/trace.ts。
import '@xyflow/react/style.css';
import '../perf/perf.css';
import { createRoot } from 'react-dom/client';
import {
  addEdge,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnSelectionChangeFunc,
} from '@xyflow/react';

declare global {
  var __trace: string[];
}
globalThis.__trace = [];
const log = (line: string) => globalThis.__trace.push(line);

const start: Node[] = ['a', 'b', 'c'].map((id, index) => ({
  id,
  position: { x: 60, y: 60 + index * 120 },
  data: { label: `节点 ${id}` },
}));
const startEdges: Edge[] = [{ id: 'a-b', source: 'a', target: 'b' }];

function describe(change: NodeChange | EdgeChange): string {
  if (change.type === 'select') return `select ${change.id}=${change.selected}`;
  if (change.type === 'position')
    return `position ${change.id} (${change.position?.x}, ${change.position?.y}) dragging=${change.dragging}`;
  if (change.type === 'dimensions')
    return `dimensions ${change.id} ${change.dimensions?.width}×${change.dimensions?.height}`;
  if (change.type === 'remove') return `remove ${change.id}`;
  return change.type;
}

// 放在组件外面：换一个新函数，画布就会再调用一次
const logSelection: OnSelectionChangeFunc = ({ nodes, edges }) =>
  log(`onSelectionChange: ${[...nodes, ...edges].map(({ id }) => id).join('、') || '没有选中'}`);

function Page() {
  const [nodes, , onNodesChange] = useNodesState(start);
  const [edges, setEdges, onEdgesChange] = useEdgesState(startEdges);
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={(changes) => {
        log(`onNodesChange: ${[...changes].map(describe).join('；')}`);
        onNodesChange(changes);
      }}
      onEdgesChange={(changes) => {
        log(`onEdgesChange: ${[...changes].map(describe).join('；')}`);
        onEdgesChange(changes);
      }}
      onConnect={(connection) => {
        log(`onConnect: ${connection.source} → ${connection.target}`);
        setEdges((current) => addEdge(connection, current));
      }}
      onNodeDragStart={() => log('onNodeDragStart')}
      onNodeDragStop={() => log('onNodeDragStop')}
      onSelectionDragStart={() => log('onSelectionDragStart')}
      onBeforeDelete={({ nodes: gone, edges: lines }) => {
        log(`onBeforeDelete: ${[...gone, ...lines].map(({ id }) => id).join('、')}`);
        return Promise.resolve(true);
      }}
      onDelete={() => log('onDelete')}
      onSelectionChange={logSelection}
    />
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
