import { useEffect, useState } from 'react';
import { clearDraft } from './drafts.ts';
import { project } from './projection.ts';
import type { RunEngine } from './run-engine.ts';
import { approvalKey, loadRuns, saveRuns } from './run-store.ts';

// #region sync
/** 打开页面时把存下的记录还给 engine，之后每次变化都存。返回取消函数 */
export function syncRuns(
  engine: RunEngine,
  account: string,
  sessionIds: readonly string[],
  onSaved: (saved: boolean) => void,
) {
  const restore = () => {
    for (const id of sessionIds) engine.restore(id, loadRuns(account, id));
  };
  const save = () => {
    const results = sessionIds.map((id) => saveRuns(account, id, engine.getRuns(id)));
    onSaved(results.every(Boolean));
    for (const run of sessionIds.flatMap((id) => engine.getRuns(id))) {
      // 已经决定、或者任务停了，草稿就没有用了
      if (project(run.id, run.entries).approval) continue;
      for (const { event } of run.entries) {
        if (event.type !== 'tool.approval_required') continue;
        clearDraft(approvalKey(account, run.id, event.data.call_id));
      }
    }
  };
  // 另一个标签页存了新的，这边合并进来
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === localStorage) restore();
  };

  restore();
  for (const id of sessionIds) engine.interrupt(id);
  save();
  const unsubscribe = engine.subscribe(save);
  window.addEventListener('storage', onStorage);
  return () => {
    unsubscribe();
    window.removeEventListener('storage', onStorage);
  };
}
// #endregion sync

export function useRunHistory(engine: RunEngine, account: string, sessionIds: readonly string[]) {
  /** 最近一次有没有存下。还没读完存下的记录时是 null */
  const [saved, setSaved] = useState<boolean | null>(null);
  useEffect(() => {
    const stop = syncRuns(engine, account, sessionIds, setSaved);
    return () => {
      stop();
      engine.dispose();
    };
  }, [engine, account, sessionIds]);
  return saved;
}
