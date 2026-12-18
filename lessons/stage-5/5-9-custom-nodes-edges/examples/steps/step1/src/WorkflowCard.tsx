// #region workflow-card
import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import { kindLabels, type WorkflowNode } from './workflow.ts';

function WorkflowCard({ data }: NodeProps<WorkflowNode>) {
  return (
    <article className="workflow-card">
      <h3>{data.title}</h3>
      <p>{data.detail}</p>
      <ul className="card-ports">
        {data.ports.map((port) => (
          <li
            key={port.id}
            className="card-port"
            data-direction={port.direction}
            data-kind={port.kind}
          >
            <strong>{port.label}</strong>
            <small>{kindLabels[port.kind]}</small>
            <Handle
              id={port.id}
              type={port.direction}
              position={port.direction === 'source' ? Position.Right : Position.Left}
              className="port-handle"
              aria-label={`${data.title} · ${port.label}（${kindLabels[port.kind]}）`}
              isConnectableStart={port.direction === 'source'}
              isConnectableEnd={port.direction === 'target'}
            />
          </li>
        ))}
      </ul>
    </article>
  );
}

export const nodeTypes = { workflow: WorkflowCard } satisfies NodeTypes;
// #endregion workflow-card
