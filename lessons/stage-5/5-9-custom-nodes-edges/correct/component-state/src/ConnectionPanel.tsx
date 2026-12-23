import { useState, type FormEvent } from 'react';
import { useActions, useGraph } from './flow.tsx';
import { portsOf, titleOf, typeLabels, type FlowNode, type NodePorts } from './workflow.ts';

type Choice = { value: string; node: string; handle: string; label: string };

function choices(nodes: readonly FlowNode[], side: keyof NodePorts): Choice[] {
  return nodes
    .filter((node) => node.type === 'step')
    .flatMap((node) =>
      portsOf(node)[side].map((port) => ({
        value: `${node.id}/${port.id}`,
        node: node.id,
        handle: port.id,
        label: `${titleOf(node.data)} · ${port.label}（${typeLabels[port.type]}）`,
      })),
    );
}

function PortSelect(props: {
  label: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {props.label}
      <select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        {props.choices.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ConnectionPanel() {
  const { nodes } = useGraph();
  const { connect, exportText, importText } = useActions();
  const outputs = choices(nodes, 'outputs');
  const inputs = choices(nodes, 'inputs');
  const [source, setSource] = useState('region/decision');
  const [target, setTarget] = useState('amount/previous');
  const [json, setJson] = useState('');

  function submitConnection(event: FormEvent) {
    event.preventDefault();
    const from = outputs.find(({ value }) => value === source) ?? outputs[0];
    const to = inputs.find(({ value }) => value === target) ?? inputs[0];
    if (!from || !to) return;
    connect({
      source: from.node,
      sourceHandle: from.handle,
      target: to.node,
      targetHandle: to.handle,
    });
  }

  return (
    <aside className="connection-panel" aria-label="连线操作">
      <form onSubmit={submitConnection}>
        <h2>连接端口</h2>
        <PortSelect label="输出端口" value={source} choices={outputs} onChange={setSource} />
        <PortSelect label="输入端口" value={target} choices={inputs} onChange={setTarget} />
        <button type="submit">添加连线</button>
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          importText(json);
        }}
      >
        <h2>流程文件</h2>
        <label>
          流程 JSON
          <textarea
            value={json}
            onChange={(event) => setJson(event.target.value)}
            rows={9}
            spellCheck={false}
          />
        </label>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={() => setJson((old) => exportText() ?? old)}
          >
            导出到文本框
          </button>
          <button type="submit">从文本框导入</button>
        </div>
      </form>
    </aside>
  );
}
