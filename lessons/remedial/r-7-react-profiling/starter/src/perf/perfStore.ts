import type { ProfilerOnRenderCallback } from 'react';
import { subscribeRenders, takeRenders } from '../renderLog.ts';

/** 一次提交的统计 */
export interface CommitStat {
  seq: number;
  /** 来自 onRender；普通生产构建不调用 onRender，这里是 undefined */
  phase: 'mount' | 'update' | 'nested-update' | undefined;
  actualDuration: number | undefined;
  baseDuration: number | undefined;
  /** 这次提交里重新渲染的行数 */
  rows: number;
  /** 重新渲染的前几行的 id */
  sample: string[];
  /** 提交后列表里一共有几行 */
  total: number;
}

export interface PerfSnapshot {
  commits: CommitStat[];
  /** 收到过 onRender 没有：用来提示普通生产构建测不到耗时 */
  timed: boolean;
}

const KEEP = 8;
let snapshot: PerfSnapshot = { commits: [], timed: false };
let seq = 0;
let pending: Pick<CommitStat, 'phase' | 'actualDuration' | 'baseDuration'> | undefined;
let scheduled = false;
const listeners = new Set<() => void>();

// region record-commit
/**
 * 挂在 <Profiler onRender> 上。同一次提交里，行组件的 layout effect 先于 onRender 运行，
 * 两边的数据在提交结束后的微任务里合成一条记录。
 */
export const recordCommit: ProfilerOnRenderCallback = (
  _id,
  phase,
  actualDuration,
  baseDuration,
) => {
  pending = { phase, actualDuration, baseDuration };
  schedule();
};
// endregion record-commit

// 普通生产构建不调用 onRender，只靠行组件的上报也能出一条记录
subscribeRenders(schedule);

function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(flush);
}

function flush() {
  scheduled = false;
  const rows = takeRenders().filter((record) => record.component === 'SessionRow');
  seq += 1;
  const commit: CommitStat = {
    seq,
    phase: pending?.phase,
    actualDuration: pending?.actualDuration,
    baseDuration: pending?.baseDuration,
    rows: rows.length,
    sample: rows.slice(0, 3).map((record) => record.key),
    total: document.querySelectorAll('.session-list > li').length,
  };
  snapshot = {
    commits: [commit, ...snapshot.commits].slice(0, KEEP),
    timed: snapshot.timed || pending !== undefined,
  };
  pending = undefined;
  for (const listener of listeners) listener();
}

export function clearCommits(): void {
  snapshot = { ...snapshot, commits: [] };
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): PerfSnapshot {
  return snapshot;
}
