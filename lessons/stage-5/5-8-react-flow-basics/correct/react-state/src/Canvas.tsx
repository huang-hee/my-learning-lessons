import {
  Background,
  Controls,
  ReactFlow,
  useReactFlow,
  type ReactFlowProps,
  type XYPosition,
} from '@xyflow/react';

const deleteKeys = ['Backspace', 'Delete'];
type Place = { onPlace: (position: XYPosition) => void };

export function Canvas({ onPlace, ...props }: ReactFlowProps & Place) {
  const { screenToFlowPosition } = useReactFlow();
  return (
    <div className="canvas">
      <ReactFlow
        {...props}
        onPaneClick={(event) =>
          onPlace(screenToFlowPosition({ x: event.clientX, y: event.clientY }))
        }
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
  );
}

export function PlacementHint({ onPlace }: Place) {
  const { screenToFlowPosition } = useReactFlow();
  return (
    <div className="placement">
      <span>点击画布空白处放置备注。</span>
      <button
        type="button"
        onClick={() => {
          const rect = document.querySelector('.canvas')!.getBoundingClientRect();
          onPlace(
            screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }),
          );
        }}
      >
        放在画布中央
      </button>
    </div>
  );
}
