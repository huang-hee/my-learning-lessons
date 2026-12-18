import type { Connection } from '@xyflow/react';
import { useState, type FormEvent } from 'react';
import {
  amountToNotice,
  noticeToRegion,
  initialNodes,
  kindLabels,
  policyToRegion,
  regionToAmount,
  type Port,
} from './workflow.ts';

function choices(direction: Port['direction']) {
  return initialNodes.flatMap(({ id, data }) =>
    data.ports
      .filter((port) => port.direction === direction)
      .map((port) => ({
        value: `${id}:${port.id}`,
        node: id,
        handle: port.id,
        label: `${data.title} · ${port.label}（${kindLabels[port.kind]}）`,
      })),
  );
}

const outputs = choices('source');
const inputs = choices('target');
const goodExample = [policyToRegion, regionToAmount, amountToNotice];
const cycleExample = [policyToRegion, regionToAmount, amountToNotice, noticeToRegion];

export function ConnectionPanel({
  onConnect,
  onImport,
}: {
  onConnect: (candidate: Connection) => void;
  onImport: (text: string) => void;
}) {
  const [source, setSource] = useState('region:decision');
  const [target, setTarget] = useState('amount:previous');
  const [json, setJson] = useState('');

  function submitConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const from = outputs.find((port) => port.value === source);
    const to = inputs.find((port) => port.value === target);
    if (from && to) {
      onConnect({
        source: from.node,
        sourceHandle: from.handle,
        target: to.node,
        targetHandle: to.handle,
      });
    }
  }

  return (
    <aside className="connection-panel" aria-label="连线操作">
      <form onSubmit={submitConnection}>
        <h2>连接端口</h2>
        <label>
          输出端口
          <select value={source} onChange={(event) => setSource(event.target.value)}>
            {outputs.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          输入端口
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            {inputs.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">添加连线</button>
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onImport(json);
        }}
      >
        <h2>导入连线</h2>
        <div className="examples">
          <button
            type="button"
            className="secondary"
            onClick={() => setJson(JSON.stringify(goodExample, null, 2))}
          >
            填入合法样例
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setJson(JSON.stringify(cycleExample, null, 2))}
          >
            填入成环样例
          </button>
        </div>
        <label>
          连线 JSON
          <textarea
            value={json}
            onChange={(event) => setJson(event.target.value)}
            rows={7}
            spellCheck={false}
          />
        </label>
        <button type="submit">校验并替换连线</button>
      </form>
    </aside>
  );
}
