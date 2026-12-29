import { BaseEdge, getSmoothStepPath, type EdgeProps, type EdgeTypes } from '@xyflow/react';
import { runStore } from './runStore.ts';
import type { Run } from './shared/contract.ts';
import type { Endpoints, FlowEdge } from './shared/workflow.ts';
import { useStore } from './store.ts';

// #region link-state
/** 一条线上有没有数据流过。返回的是文字，没变就不重新渲染 */
export function linkState(run: Run | null, { source, sourceHandle }: Endpoints) {
  const from = run?.nodes[source];
  if (from?.status !== 'completed' && from?.status !== 'skipped') return 'waiting';
  return Object.hasOwn(from.outputs, sourceHandle) ? 'sent' : 'empty';
}

function RunEdge({ markerEnd, ...edge }: EdgeProps<FlowEdge>) {
  const { source, target, sourceHandleId, targetHandleId } = edge;
  const ends = {
    source,
    sourceHandle: sourceHandleId ?? '',
    target,
    targetHandle: targetHandleId ?? '',
  };
  const state = useStore(runStore, ({ run }) => linkState(run, ends));
  const [path] = getSmoothStepPath(edge);
  return <BaseEdge path={path} markerEnd={markerEnd} className={`run-edge ${state}`} />;
}
// #endregion link-state

export const edgeTypes = { run: RunEdge } satisfies EdgeTypes;
