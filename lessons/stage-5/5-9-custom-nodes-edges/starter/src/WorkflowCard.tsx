import { type NodeProps, type NodeTypes } from '@xyflow/react';
import type { WorkflowNode } from './workflow.ts';

function WorkflowCard({ data }: NodeProps<WorkflowNode>) {
  return (
    <article className="workflow-card">
      <h3>{data.title}</h3>
      <p>{data.detail}</p>
    </article>
  );
}

export const nodeTypes = { workflow: WorkflowCard } satisfies NodeTypes;
