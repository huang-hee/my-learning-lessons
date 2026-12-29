import { BaseEdge, getSmoothStepPath, type EdgeProps, type EdgeTypes } from '@xyflow/react';
import type { Run } from './shared/contract.ts';
import type { Endpoints, FlowEdge } from './shared/workflow.ts';

/**
 * 第 1 步：一条线上有没有数据流过。
 * 上游还没有结论是 waiting，端口送出了数据是 sent，有了结论但这个端口没有数据是 empty
 */
export function linkState(run: Run | null, ends: Endpoints): 'waiting' | 'sent' | 'empty' {
  void [run, ends];
  return 'waiting';
}

function RunEdge({ markerEnd, ...edge }: EdgeProps<FlowEdge>) {
  // 第 1 步：从 runStore 取运行，算出 state
  const state = 'waiting';
  const [path] = getSmoothStepPath(edge);
  return <BaseEdge path={path} markerEnd={markerEnd} className={`run-edge ${state}`} />;
}

export const edgeTypes = { run: RunEdge } satisfies EdgeTypes;
