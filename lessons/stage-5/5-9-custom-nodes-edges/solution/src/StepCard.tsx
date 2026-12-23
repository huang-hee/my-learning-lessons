import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import { memo, useEffect, useRef } from 'react';
import { ParamsForm } from './ParamsForm.tsx';
import {
  portsOf,
  titleOf,
  typeLabels,
  type Port,
  type StepNode,
  type UnknownNode,
} from './workflow.ts';

// #region port-row
type PortRowProps = { title: string; port: Port; type: 'source' | 'target' };

function PortRow({ title, port, type }: PortRowProps) {
  const dataType = typeLabels[port.type];
  return (
    <li className="card-port" data-direction={type} data-kind={port.type}>
      <strong>{port.label}</strong>
      {port.required && <em>必接</em>}
      <small>{dataType}</small>
      <Handle
        id={port.id}
        type={type}
        position={type === 'source' ? Position.Right : Position.Left}
        className="port-handle"
        aria-label={`${title} · ${port.label}（${dataType}）`}
      />
    </li>
  );
}
// #endregion port-row

// #region step-card
const StepCard = memo(function StepCard({ id, data }: NodeProps<StepNode>) {
  const { inputs, outputs } = portsOf({ id, type: 'step', position: { x: 0, y: 0 }, data });
  const title = titleOf(data);

  // 端口换了次序但卡片没有变高时，画布不会自己重新量端口的位置
  const updateNodeInternals = useUpdateNodeInternals();
  const order = outputs.map((port) => port.id).join();
  const measured = useRef(order);
  useEffect(() => {
    // 卡片刚放上去时画布自己会量，再叫它量一遍，大图会慢很多
    if (measured.current === order) return;
    measured.current = order;
    updateNodeInternals(id);
  }, [id, order, updateNodeInternals]);

  return (
    <article className="step-card">
      <h3>{title}</h3>
      <div className="nodrag nokey">
        <ParamsForm id={id} kind={data.kind} params={data.params} />
      </div>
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
// #endregion step-card

// #region unknown-card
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
// #endregion unknown-card

export const nodeTypes = { step: StepCard, unknown: UnknownCard } satisfies NodeTypes;
