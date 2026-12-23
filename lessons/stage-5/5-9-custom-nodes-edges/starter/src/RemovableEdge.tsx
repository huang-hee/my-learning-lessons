import { BaseEdge, getSmoothStepPath, type EdgeProps, type EdgeTypes } from '@xyflow/react';
import type { FlowEdge } from './workflow.ts';

function RemovableEdge({ id, markerEnd, ...ends }: EdgeProps<FlowEdge>) {
  const [path] = getSmoothStepPath(ends);
  // 第 3 步：连线选中时，在中点画一个删除按钮
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} />;
}

export const edgeTypes = { removable: RemovableEdge } satisfies EdgeTypes;
