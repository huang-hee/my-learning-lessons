import {
  BaseEdge,
  EdgeToolbar,
  getSmoothStepPath,
  type EdgeProps,
  type EdgeTypes,
} from '@xyflow/react';
import { useActions } from './flow.tsx';
import type { FlowEdge } from './workflow.ts';

function RemovableEdge({ id, markerEnd, ...ends }: EdgeProps<FlowEdge>) {
  const { removeEdge } = useActions();
  const [path, middleX, middleY] = getSmoothStepPath(ends);
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      {/* 只在连线选中时出现，层级跟着选中的连线一起抬高，不会被它盖住 */}
      <EdgeToolbar edgeId={id} x={middleX} y={middleY}>
        <button
          type="button"
          className="edge-button nopan"
          aria-label="删除这条连线"
          onClick={() => removeEdge(id)}
        >
          ×
        </button>
      </EdgeToolbar>
    </>
  );
}

export const edgeTypes = { removable: RemovableEdge } satisfies EdgeTypes;
