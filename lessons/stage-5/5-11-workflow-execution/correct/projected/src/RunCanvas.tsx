import {
  Background,
  Controls,
  ReactFlow,
  useNodesState,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import { useEffect } from 'react';
import { shownStatus } from './labels.ts';
import { nodeTypes, type RunData } from './RunCard.tsx';
import { edgeTypes } from './RunEdge.tsx';
import { runStore, select, type RunState } from './runStore.ts';
import { useStore } from './store.ts';

const onSelectionChange = ({ nodes }: OnSelectionChangeParams) => select(nodes[0]?.id ?? null);

type Item = RunState['canvas']['nodes'][number];

/** 把运行的状态写进节点的 data。这一步没有变的节点原样返回，画布就不会重新渲染它 */
function project(nodes: Item[], { run }: RunState): Item[] {
  return nodes.map((node) => {
    const data = node.data as Item['data'] & RunData;
    const now = run?.nodes[node.id];
    const shown = shownStatus(run, node.id);
    if (data.now === now && data.shown === shown) return node;
    return Object.assign({}, node, { data: { ...data, now, shown } });
  });
}

function Drawing({ canvas }: { canvas: RunState['canvas'] }) {
  const [nodes, setNodes, onNodesChange] = useNodesState(
    project(canvas.nodes, runStore.getState()),
  );
  useEffect(
    () => runStore.subscribe(() => setNodes((items) => project(items, runStore.getState()))),
    [setNodes],
  );
  return (
    <ReactFlow
      nodes={nodes}
      onNodesChange={onNodesChange}
      defaultEdges={canvas.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onSelectionChange={onSelectionChange}
      nodesDraggable={false}
      nodesConnectable={false}
      deleteKeyCode={null}
      fitView
      minZoom={0.1}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export function RunCanvas() {
  const version = useStore(runStore, (state) => state.version);
  const canvas = useStore(runStore, (state) => state.canvas);
  return version === 0 ? null : <Drawing key={version} canvas={canvas} />;
}
