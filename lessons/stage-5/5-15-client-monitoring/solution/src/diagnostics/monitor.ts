// region imports
import { CATALOG } from './catalog.ts';
import { attachCapture } from './capture.ts';
import { createErrorGate } from './error-gate.ts';
import { pickFields } from './pick-fields.ts';
import { LIMIT, type Context, type Report, type Source } from './report.ts';
import { sampled } from './sampling.ts';
import { createTrail } from './trail.ts';
import { createTransport, type TransportOptions } from './transport.ts';
// endregion imports

// region types
export type MonitorOptions = TransportOptions & {
  /** 每次上报时现取，拿到的是出事那一刻的 */
  context: () => Context;
  /** 行为和性能的抽样率。错误不抽样 */
  rates?: { action: number; metric: number };
};

export type Recorder = {
  /** 记一个登记过的事件 */
  record: (name: string, data?: Record<string, unknown>) => void;
  /** componentStack 是 React 给的组件线索 */
  reportError: (error: unknown, source?: Source, componentStack?: string) => void;
};

export type Monitor = Recorder & {
  /** 记下此刻的环境，加上这次请求的编号。以后用返回的两个函数上报，环境不再变 */
  bind: (scope: Pick<Context, 'traceId'>) => Recorder;
  flush: () => Promise<void>;
  dispose: () => void;
};
// endregion types

// region monitor
export function createMonitor({
  context,
  rates = { action: 0.1, metric: 0.25 },
  ...options
}: MonitorOptions): Monitor {
  const trail = createTrail(LIMIT.trail);
  const transport = createTransport(options);

  /** 一个一个地取，context 里多出来的字段带不出去 */
  function envelope(from: Context) {
    const { release, route, visitId, sessionId, runId, traceId } = from;
    return {
      id: crypto.randomUUID(),
      at: Date.now(),
      release,
      route,
      visitId,
      ...(sessionId && { sessionId }),
      ...(runId && { runId }),
      ...(traceId && { traceId }),
    };
  }
  // endregion monitor

  // region record
  function record(from: Context, name: string, data?: Record<string, unknown>) {
    const fields = pickFields(name, data);
    if (!fields) return;
    // 先记面包屑，再抽样：没抽中的访问出了错，一样看得到前几步
    trail.add(name, fields);
    const { kind } = CATALOG[name]!;
    const rate = rates[kind];
    if (!sampled(from.visitId, rate)) return;
    transport.push({ ...envelope(from), kind, name, count: 1, rate, data: fields });
  }
  // endregion record

  // region errors
  type Detail = { source: Source; seen: Omit<Report, 'kind' | 'name' | 'count' | 'rate'> };
  const gate = createErrorGate<Detail>((error, { source, seen }, count) => {
    transport.push({ ...seen, kind: 'error', name: error.type, count, rate: 1, source, error });
  });
  /** 环境和前几步在出错的当时取，合并上报时已经过了十秒 */
  function reportError(from: Context, error: unknown, source: Source, componentStack?: string) {
    const seen = { ...envelope(from), trail: trail.read() };
    gate.accept(error, { source, seen }, componentStack);
  }

  /** 每次上报都问一遍 from：平时问到的是现在，绑定之后问到的一直是当时 */
  const recorder = (from: () => Context): Recorder => ({
    record: (name, data) => record(from(), name, data),
    reportError: (error, source = 'handled', stack) => reportError(from(), error, source, stack),
  });
  const now = recorder(context);
  const detach = attachCapture(now.reportError);
  // endregion errors

  // region lifecycle
  const onHide = () => {
    if (document.visibilityState !== 'hidden') return;
    gate.flush();
    transport.sendRest();
  };
  document.addEventListener('visibilitychange', onHide);

  return {
    ...now,
    bind(scope) {
      const then = { ...context(), ...scope };
      return recorder(() => then);
    },
    flush: transport.flush,
    dispose() {
      document.removeEventListener('visibilitychange', onHide);
      detach();
      gate.dispose();
      transport.dispose();
    },
  };
}
// endregion lifecycle
