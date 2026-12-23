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
/** limit 是没有人看的运行最多留几份 */
export function createRunCache(connect: Connect, _limit: number): RunCache {
  void _limit;
  const stores = new Map<string, RunStore>();

  function get(runId: string): RunStore {
    let store = stores.get(runId);
    if (!store) {
      store = createRunStore(runId);
      stores.set(runId, store);
    }
    return store;
  }

  return {
    get,
    retain(runId) {
      connect(runId, 0, get(runId).push);
      return () => {};
    },
    size: () => stores.size,
  };
}
// endregion cache
