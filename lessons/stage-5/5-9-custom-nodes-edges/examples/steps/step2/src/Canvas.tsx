import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type AriaLabelConfig,
  type FinalConnectionState,
} from '@xyflow/react';
import { flowStore } from './flowStore.ts';
import { edgeTypes } from './RemovableEdge.tsx';
import { nodeTypes } from './StepCard.tsx';
import { useStore } from './store.ts';

const actions = flowStore.getState();

const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed, color: '#147b75' } };
// 数字的单位是像素，按比例留白要写成百分比
const fitOptions = { padding: '4%' } as const;
const deleteKeys = ['Backspace', 'Delete'];

const directions: Record<string, string> = { up: '上', down: '下', left: '左', right: '右' };
const labels: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default':
    '按回车或空格选中节点，再按方向键移动，按住 Shift 移动得更远。按删除键删除，按 Escape 取消选中。',
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
    `节点已向${directions[direction] ?? direction}移动，现在在 x ${x}，y ${y}`,
  'edge.a11yDescription.default': '按回车或空格选中连线，按删除键删除，按 Escape 取消选中。',
  // #region control-labels
  // 第 3 步：缩放控件的中文名称
  // #endregion control-labels
};

export function Canvas() {
  const nodes = useStore(flowStore, (state) => state.nodes);
  const edges = useStore(flowStore, (state) => state.edges);
  // 第 3 步：记下正在改接的连线

  // #region explain
  /** 在不能接的端口上松手时，说明原因 */
  function explain(_event: MouseEvent | TouchEvent, state: FinalConnectionState) {
    const { isValid, fromHandle, toHandle } = state;
    if (isValid || !fromHandle || !toHandle) return;
    if (fromHandle.type === toHandle.type) return actions.reject('port');
    const [output, input] =
      fromHandle.type === 'source' ? [fromHandle, toHandle] : [toHandle, fromHandle];
    const ends = {
      source: output.nodeId,
      sourceHandle: output.id ?? null,
      target: input.nodeId,
      targetHandle: input.id ?? null,
    };
    const reason = actions.check(ends);
    if (reason) actions.reject(reason);
  }
  // #endregion explain

  return (
    <div className="workflow-canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={actions.onNodesChange}
        onEdgesChange={actions.onEdgesChange}
        // #region connection-props
        isValidConnection={(ends) => actions.check(ends) === null}
        onConnect={actions.connect}
        onConnectEnd={explain}
        // #endregion connection-props
        // #region reconnect-props
        // 第 3 步：onReconnectStart、onReconnect、onReconnectEnd
        // #endregion reconnect-props
        defaultEdgeOptions={edgeDefaults}
        connectOnClick={false}
        deleteKeyCode={deleteKeys}
        ariaLabelConfig={labels}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.15}
      >
        <Background gap={22} color="#c9d8df" />
        <Controls showInteractive={false} fitViewOptions={fitOptions} />
      </ReactFlow>
    </div>
  );
}
