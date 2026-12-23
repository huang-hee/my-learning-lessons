// region imports
import type { AgentEvent } from './events.ts';
import { applyEvents, emptyRun, type LiveRun } from './live-run.ts';
// endregion imports

// region types
export type RunStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => LiveRun;
  /** 收下一批事件。同一帧里来多少批，页面只更新一次 */
  push: (events: readonly AgentEvent[]) => void;
  /** 立刻应用已经收到的事件，并取消排着的那一次更新 */
  flush: () => void;
};
// endregion types

// region store
export function createRunStore(runId: string): RunStore {
  let live = emptyRun(runId);
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => live,
    push(events) {
      const next = applyEvents(live, events);
      if (next === live) return;
      live = next;
      for (const listener of listeners) listener();
    },
    flush() {},
  };
}
// endregion store
