import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import { memo } from 'react';
import { labelId } from './flow.ts';
import { secondsOf, shownStatus, statusLabels } from './labels.ts';
import { runStore } from './runStore.ts';
import { definitionOf, titleOf, type Port, type StepNode } from './shared/workflow.ts';
import { useStore } from './store.ts';

function PortRow({ port, type }: { port: Port; type: 'source' | 'target' }) {
  return (
    <li className="card-port" data-direction={type} data-kind={port.type}>
      {port.label}
      <Handle
        id={port.id}
        type={type}
        position={type === 'source' ? Position.Right : Position.Left}
        className="port-handle"
        isConnectable={false}
      />
    </li>
  );
}

// #region step-status
/** 只取自己这一步。别的步骤变了，取到的还是同一个对象，不会重新渲染 */
function StepStatus({ id }: { id: string }) {
  const node = useStore(runStore, ({ run }) => run?.nodes[id]);
  const shown = useStore(runStore, ({ run }) => shownStatus(run, id));
  if (!node || !shown) return <div className="step-status">还没有运行</div>;
  const { icon, text } = statusLabels[shown];
  const notes = [
    node.reused && '沿用上一次的结果',
    node.attempts > 1 && `第 ${node.attempts} 次尝试`,
    secondsOf(node),
  ].filter(Boolean);
  return (
    <div className="step-status" data-status={shown}>
      <strong>
        <span aria-hidden="true">{icon}</span> {text}
      </strong>
      {notes.length > 0 && <small>{notes.join('，')}</small>}
      {node.error && <p>{node.error.message}</p>}
    </div>
  );
}
// #endregion step-status

const RunCard = memo(function RunCard({ id, data }: NodeProps<StepNode>) {
  const { inputs, outputs, fields } = definitionOf(data.kind);
  return (
    <article className="run-card">
      <div id={labelId(id)}>
        <h3>{titleOf(data)}</h3>
        <StepStatus id={id} />
      </div>
      {fields.map(({ name, label }) => (
        <p key={name} className="card-param">
          {label}：{data.params[name] as string | number}
        </p>
      ))}
      <ul className="card-ports">
        {inputs.map((port) => (
          <PortRow key={`in-${port.id}`} port={port} type="target" />
        ))}
        {outputs(data.params).map((port) => (
          <PortRow key={`out-${port.id}`} port={port} type="source" />
        ))}
      </ul>
    </article>
  );
});

export const nodeTypes = { step: RunCard } satisfies NodeTypes;
