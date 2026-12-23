import type { AgentEvent } from './events.ts';
import { createRunStore, type RunStore } from './run-store.ts';

// region types
/** 从 afterSeq 之后接着推事件，返回断开连接的函数 */
export type Connect = (
  runId: string,
  afterSeq: number,
  onEvents: (events: readonly AgentEvent[]) => void,
) => () => void;

export type RunCache = {
  /** 取出这次运行的状态，没有就新建一份空的。只取，不连接 */
  get: (runId: string) => RunStore;
  /** 面板开始看这次运行，返回「不看了」。同一次运行可以有几个面板同时看 */
  retain: (runId: string) => () => void;
  /** 现在留着几份 */
  size: () => number;
};
// endregion types

// region cache
type Entry = { store: RunStore; viewers: number; disconnect?: () => void };

/** limit 是没有人看的运行最多留几份 */
export function createRunCache(connect: Connect, limit: number): RunCache {
  // Map 按放进去的先后排，越靠前越久没有打开过
  const entries = new Map<string, Entry>();

  function open(runId: string): Entry {
    const entry = entries.get(runId) ?? { store: createRunStore(runId), viewers: 0 };
    // 挪到最后。页面切换时先 get 新的、再放掉旧的，刚取走的这份不能在这时被删
    entries.delete(runId);
    entries.set(runId, entry);
    return entry;
  }

  function trim() {
    let idle = [...entries.values()].filter((entry) => entry.viewers === 0).length;
    for (const [runId, entry] of entries) {
      if (idle <= limit) return;
      if (entry.viewers > 0) continue;
      entries.delete(runId);
      idle -= 1;
    }
  }

  return {
    get: (runId) => open(runId).store,
    retain(runId) {
      const entry = open(runId);
      entry.viewers += 1;
      entry.disconnect ??= connect(runId, entry.store.getSnapshot().run.lastSeq, entry.store.push);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.viewers -= 1;
        if (entry.viewers > 0) return;
        entry.disconnect?.();
        entry.disconnect = undefined;
        // 已经收到的先算进去，下次才能从正确的序号接着读
        entry.store.flush();
        trim();
      };
    },
    size: () => entries.size,
  };
}
// endregion cache
