// 装配：监控在这里创建，接到 React 和 gateway 上。练习里不用改。
import { createRoot } from 'react-dom/client';
import { createMonitor } from '../diagnostics/monitor.ts';
import type { TransportState } from '../diagnostics/transport.ts';
import { observeVitals } from '../diagnostics/vitals.ts';
import { createGateway } from '../gateway/gateway.ts';
import { App } from './App.tsx';
import { placeOf } from './routes.ts';
import { gatewayHooks, rootOptions } from './wire.ts';
import './styles.css';

if (location.pathname === '/') history.replaceState(null, '', '/runs/run_1042');

let state: TransportState = { pending: 0, dropped: 0, phase: 'idle' };
const listeners = new Set<() => void>();

// region wiring
let traceId: string | undefined;
const visitId = crypto.randomUUID();
const monitor = createMonitor({
  context: () => ({
    release: import.meta.env.MODE === 'production' ? '2.4.0' : 'dev',
    ...placeOf(location.pathname),
    visitId,
    sessionId: 'session_7',
    traceId,
  }),
  // 示例页要看到每一条，不抽样
  rates: { action: 1, metric: 1 },
  onChange(next) {
    state = next;
    for (const listener of listeners) listener();
  },
});
const gateway = createGateway(gatewayHooks(monitor, (id) => (traceId = id)));
observeVitals((values) => monitor.record('page_vitals', values));

const root = createRoot(document.getElementById('root')!, rootOptions(monitor));
root.render(
  <App
    gateway={gateway}
    monitor={monitor}
    transport={{
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      read: () => state,
    }}
  />,
);
// endregion wiring
