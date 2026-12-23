// region imports
import type { Context, Source } from './report.ts';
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
export function createMonitor(options: MonitorOptions): Monitor {
  const transport = createTransport(options);
  const recorder: Recorder = { record() {}, reportError() {} };
  return {
    ...recorder,
    bind: () => recorder,
    flush: transport.flush,
    dispose: transport.dispose,
  };
}
// endregion monitor
