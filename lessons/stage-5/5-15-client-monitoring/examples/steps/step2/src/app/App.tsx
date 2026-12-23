// 外壳：路由和布局。练习里不用改。
import { useState, useSyncExternalStore } from 'react';
import type { Monitor } from '../diagnostics/monitor.ts';
import type { TransportState } from '../diagnostics/transport.ts';
import type { Gateway } from '../gateway/gateway.ts';
import { RunPanel } from '../run/RunPanel.tsx';
import { SessionPanel } from '../session/SessionPanel.tsx';
import { ReceiverPanel } from './ReceiverPanel.tsx';

const RUNS = ['run_1042', 'run_1041', 'run_1040'];

type Props = {
  gateway: Gateway;
  monitor: Monitor;
  transport: { subscribe: (listener: () => void) => () => void; read: () => TransportState };
};

export function App({ gateway, monitor, transport }: Props) {
  const [runId, setRunId] = useState(RUNS[0]!);
  const state = useSyncExternalStore(transport.subscribe, transport.read);

  function open(next: string) {
    history.replaceState(null, '', `/runs/${next}?from=demo`);
    setRunId(next);
    monitor.record('run_opened');
  }

  return (
    <main>
      <header>
        <h1>Agent 工作台</h1>
        <label>
          运行
          <select value={runId} onChange={(event) => open(event.target.value)}>
            {RUNS.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
      </header>
      <div className="screen">
        <SessionPanel gateway={gateway} onAction={monitor.record} />
        <RunPanel key={runId} gateway={gateway} runId={runId} />
        <ReceiverPanel state={state} onFlush={() => void monitor.flush()} />
      </div>
    </main>
  );
}
