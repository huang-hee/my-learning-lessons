import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import { memo } from 'react';
import { labelId } from './flow.ts';
import { statusLabels, type ShownStatus } from './labels.ts';
import type { NodeRun } from './shared/contract.ts';
import { definitionOf, titleOf, type StepNode } from './shared/workflow.ts';

/** 画布投影进来的状态 */
export type RunData = { now?: NodeRun; shown?: ShownStatus };

const RunCard = memo(function RunCard({ id, data }: NodeProps<StepNode>) {
  const { now, shown } = data as StepNode['data'] & RunData;
  const { inputs, outputs } = definitionOf(data.kind);
  return (
    <article className="run-card">
      <header id={labelId(id)}>
        {titleOf(data)} {shown && statusLabels[shown].text}
      </header>
      {now?.error && <p>{now.error.message}</p>}
      {inputs.map((port) => (
        <div className="card-port" key={port.id}>
          {port.label}
          <Handle id={port.id} type="target" position={Position.Left} />
        </div>
      ))}
      {outputs(data.params).map((port) => (
        <div className="card-port" key={port.id}>
          {port.label}
          <Handle id={port.id} type="source" position={Position.Right} />
        </div>
      ))}
    </article>
  );
});

export const nodeTypes = { step: RunCard } satisfies NodeTypes;
