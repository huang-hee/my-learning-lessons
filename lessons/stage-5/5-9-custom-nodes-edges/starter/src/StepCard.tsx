import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import { memo } from 'react';
import { ParamsForm } from './ParamsForm.tsx';
import {
  portsOf,
  titleOf,
  typeLabels,
  type Port,
  type StepNode,
  type UnknownNode,
} from './workflow.ts';

type PortRowProps = { title: string; port: Port; type: 'source' | 'target' };

function PortRow({ port, type }: PortRowProps) {
  const dataType = typeLabels[port.type];
  return (
    <li className="card-port" data-direction={type} data-kind={port.type}>
      <strong>{port.label}</strong>
      {port.required && <em>必接</em>}
      <small>{dataType}</small>
      {/* 第 1 步：在这里放端口 */}
    </li>
  );
}

const StepCard = memo(function StepCard({ id, data }: NodeProps<StepNode>) {
  const { inputs, outputs } = portsOf({ id, type: 'step', position: { x: 0, y: 0 }, data });
  const title = titleOf(data);

  // 第 1 步：端口变了以后让画布重新量

  return (
    <article className="step-card">
      <h3>{title}</h3>
      <ParamsForm id={id} kind={data.kind} params={data.params} />
      <ul className="card-ports">
        {inputs.map((port) => (
          <PortRow key={`in-${port.id}`} title={title} port={port} type="target" />
        ))}
        {outputs.map((port) => (
          <PortRow key={`out-${port.id}`} title={title} port={port} type="source" />
        ))}
      </ul>
    </article>
  );
});

/** 占位卡片：原有的连线照样画出来，不能再接新的 */
function UnknownCard({ data }: NodeProps<UnknownNode>) {
  return (
    <article className="step-card unknown">
      <h3>{data.kind}</h3>
      <p>这个版本不认识这种节点。内容会原样保留。</p>
      {data.inputs.map((id) => (
        <Handle key={id} id={id} type="target" position={Position.Left} isConnectable={false} />
      ))}
      {data.outputs.map((id) => (
        <Handle key={id} id={id} type="source" position={Position.Right} isConnectable={false} />
      ))}
    </article>
  );
}

export const nodeTypes = { step: StepCard, unknown: UnknownCard } satisfies NodeTypes;
