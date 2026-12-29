// 装配：把 5.15 的采集接到这个页面上。换监控方案只改这个文件。
import type { RootOptions } from 'react-dom/client';
import { createMonitor, type Monitor } from './diagnostics/monitor.ts';
import { observeVitals } from './diagnostics/vitals.ts';
import { readPlace } from './place.ts';
import { project } from './projection.ts';
import type { RunEngine } from './run-engine.ts';

declare const __WORKBENCH_COLLECT__: boolean;
declare const __WORKBENCH_RELEASE__: string;

/** 没有配置收集地址的构建不上报，例如离线的静态页和桌面版 */
export const monitor: Monitor | null =
  typeof __WORKBENCH_COLLECT__ !== 'undefined' && __WORKBENCH_COLLECT__ ? connect() : null;

function connect(): Monitor {
  const visitId = crypto.randomUUID();
  const monitor = createMonitor({
    context: () => ({
      release: __WORKBENCH_RELEASE__,
      // 只有一个页面，地址里的编号另外取，不照抄整条地址
      route: '/',
      visitId,
      ...placeIds(),
    }),
    rates: { action: 1, metric: 1 },
  });
  observeVitals((values) => monitor.record('page_vitals', values));
  return monitor;
}

/** 地址谁都能改，只收编号会用到的字符，别的整个不报 */
function placeIds() {
  const { sessionId, runId } = readPlace(location.search);
  return {
    ...(sessionId && /^[a-z]{1,20}$/.test(sessionId) && { sessionId }),
    ...(runId && /^[\w-]{1,64}$/.test(runId) && { runId }),
  };
}

// #region root
/** 传给 createRoot：错误边界接住的、没接住的，都报一次 */
export function rootOptions(): RootOptions {
  const report = (error: unknown, { componentStack }: { componentStack?: string | undefined }) => {
    console.error(error, componentStack);
    monitor?.reportError(error, 'render', componentStack);
  };
  return { onCaughtError: report, onUncaughtError: report };
}
// #endregion root

// #region runs
/** 每次停下来时报一次结果和用时，等人确认的时间不算。问了什么、答了什么都不报 */
export function watchRuns(engine: RunEngine, sessionIds: readonly string[]) {
  /** 正在执行的任务，和它从什么时候开始执行 */
  const running = new Map<string, string>();
  return engine.subscribe(() => {
    for (const run of sessionIds.flatMap((id) => engine.getRuns(id))) {
      const { status } = project(run.id, run.entries);
      const { at } = run.entries.at(-1)!.event;
      const since = running.get(run.id);
      if (status === 'running') running.set(run.id, since ?? at);
      else if (since !== undefined) {
        running.delete(run.id);
        const duration = Date.parse(at) - Date.parse(since);
        monitor?.record('run_settled', { outcome: status, duration });
      }
    }
  });
}
// #endregion runs
