import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  useReactFlow,
  type AriaLabelConfig,
  type DefaultEdgeOptions,
  type XYPosition,
} from '@xyflow/react';
import { draftStore } from './draftStore.ts';
import { useStore } from './store.ts';

const actions = draftStore.getState();

// 传给 ReactFlow 的对象和数组放在组件外面，每次渲染都是同一个引用
const edgeOptions: DefaultEdgeOptions = { markerEnd: { type: MarkerType.ArrowClosed } };
const deleteKeys = ['Backspace', 'Delete'];

// #region labels
const directions: Record<string, string> = { up: '上', down: '下', left: '左', right: '右' };
const labels: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default':
    '按回车或空格选中节点，再按方向键移动，按住 Shift 移动得更远。按删除键删除，按 Escape 取消选中。',
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
    `节点已向${directions[direction] ?? direction}移动，现在在 x ${x}，y ${y}`,
  'edge.a11yDescription.default': '按回车或空格选中连线，按删除键删除，按 Escape 取消选中。',
  'controls.ariaLabel': '视口控制',
  'controls.zoomIn.ariaLabel': '放大',
  'controls.zoomOut.ariaLabel': '缩小',
  'controls.fitView.ariaLabel': '适应画布',
};
// #endregion labels

// #region place-note
/** 返回一个函数：把窗口里的一点换成流程坐标，在那里放一张备注 */
function usePlaceNote() {
  const { screenToFlowPosition } = useReactFlow();
  return (clientPosition: XYPosition) => actions.addNote(screenToFlowPosition(clientPosition));
}
// #endregion place-note

// #region canvas
export function Canvas() {
  const nodes = useStore(draftStore, (state) => state.nodes);
  const edges = useStore(draftStore, (state) => state.edges);
  const viewport = useStore(draftStore, (state) => state.viewport);
  const placing = useStore(draftStore, (state) => state.placing);
  const placeNote = usePlaceNote();

  return (
    <div className={placing ? 'canvas placing' : 'canvas'}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        viewport={viewport}
        onNodesChange={actions.onNodesChange}
        onEdgesChange={actions.onEdgesChange}
        onViewportChange={actions.onViewportChange}
        onConnect={actions.onConnect}
        onBeforeDelete={actions.onBeforeDelete}
        onPaneClick={(event) => placeNote({ x: event.clientX, y: event.clientY })}
        defaultEdgeOptions={edgeOptions}
        zoomOnDoubleClick={false}
        zoomOnScroll={false}
        deleteKeyCode={deleteKeys}
        ariaLabelConfig={labels}
      >
        <Background color="#b0c0c8" gap={20} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

// #endregion canvas

/** 放置模式的提示。「放在画布中央」给不方便点击画布的人用 */
export function PlacementHint() {
  const placing = useStore(draftStore, (state) => state.placing);
  const placeNote = usePlaceNote();
  if (!placing) return null;

  function placeAtCenter() {
    const rect = document.querySelector('.canvas')!.getBoundingClientRect();
    placeNote({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  return (
    <div className="placement">
      <span>点击画布空白处放置备注。</span>
      <button type="button" onClick={placeAtCenter}>
        放在画布中央
      </button>
    </div>
  );
}
