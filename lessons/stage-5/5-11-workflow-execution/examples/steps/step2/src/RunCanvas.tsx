import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type AriaLabelConfig,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import { nodeTypes } from './RunCard.tsx';
import { edgeTypes } from './RunEdge.tsx';
import { runStore, select } from './runStore.ts';
import { useStore } from './store.ts';

const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed } };
const fitOptions = { padding: '4%' } as const;
const labels: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default': '按回车或空格选中步骤，查看它的数据和日志。',
  'edge.a11yDescription.default': '',
  'controls.ariaLabel': '视口控制',
  'controls.zoomIn.ariaLabel': '放大',
  'controls.zoomOut.ariaLabel': '缩小',
  'controls.fitView.ariaLabel': '适应画布',
};
const onSelectionChange = ({ nodes }: OnSelectionChangeParams) => select(nodes[0]?.id ?? null);

// #region run-canvas
/** 只读的画布。节点交给画布自己管，换了一版定义才整个重来 */
export function RunCanvas() {
  const version = useStore(runStore, (state) => state.version);
  const canvas = useStore(runStore, (state) => state.canvas);
  if (version === 0) return null;
  return (
    <ReactFlow
      key={version}
      defaultNodes={canvas.nodes}
      defaultEdges={canvas.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultEdgeOptions={edgeDefaults}
      onSelectionChange={onSelectionChange}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      deleteKeyCode={null}
      ariaLabelConfig={labels}
      fitView
      fitViewOptions={fitOptions}
      minZoom={0.1}
    >
      <Background gap={20} color="#c9d8df" />
      <Controls showInteractive={false} fitViewOptions={fitOptions} />
    </ReactFlow>
  );
}
// #endregion run-canvas
