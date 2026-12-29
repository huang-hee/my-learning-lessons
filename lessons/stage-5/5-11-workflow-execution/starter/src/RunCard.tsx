import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import { memo } from 'react';
import { labelId } from './flow.ts';
import { definitionOf, titleOf, type Port, type StepNode } from './shared/workflow.ts';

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

/**
 * 第 1 步：这一步的状态，图标和说法用 labels.ts 里的。失败了写上原因。
 * 最外面是 <div className="step-status" data-status={状态}>，只取自己这一步的数据
 */
function StepStatus({ id }: { id: string }) {
  void id;
  return <div className="step-status">还没有运行</div>;
}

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
