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
  let queue: AgentEvent[] = [];
  let cancel: (() => void) | undefined;
  const listeners = new Set<() => void>();

  function flush() {
    cancel?.();
    cancel = undefined;
    const next = applyEvents(live, queue);
    queue = [];
    if (next === live) return;
    live = next;
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => live,
    push(events) {
      for (const event of events) queue.push(event);
      cancel ??= nextPaint(flush);
    },
    flush,
  };
}
// endregion store

// region next-paint
/** 下一帧之前执行一次。页面在后台时浏览器不给动画帧，由计时器兜底 */
function nextPaint(run: () => void): () => void {
  const frame = requestAnimationFrame(run);
  const timer = setTimeout(run, 200);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
// endregion next-paint
