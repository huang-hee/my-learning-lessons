// 状态在页面上的说法。练习里不用改这个文件。
import {
  isEnded,
  type NodeRun,
  type NodeStatus,
  type Run,
  type RunStatus,
} from './shared/contract.ts';

// #region shown-status
/** 页面上比数据里多一种：运行已经结束，这一步还没轮到 */
export type ShownStatus = NodeStatus | 'blocked';

/** 状态 → 图标和说法。不能只靠颜色，颜色分不清的人也要看得懂 */
export const statusLabels: Record<ShownStatus, { icon: string; text: string }> = {
  pending: { icon: '○', text: '等待中' },
  running: { icon: '◐', text: '正在执行' },
  waiting_approval: { icon: '?', text: '等人确认' },
  completed: { icon: '✓', text: '已完成' },
  failed: { icon: '✕', text: '失败' },
  skipped: { icon: '–', text: '已跳过' },
  cancelled: { icon: '■', text: '已取消' },
  blocked: { icon: '·', text: '没有轮到' },
};
// #endregion shown-status

export const runLabels: Record<RunStatus, string> = {
  queued: '排队中',
  running: '正在执行',
  waiting_approval: '等人确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

/** 花了多少秒。还没结束、没有执行过的返回空 */
export function secondsOf(times: Pick<NodeRun, 'started_at' | 'ended_at'>): string {
  const { started_at, ended_at } = times;
  if (!started_at || !ended_at) return '';
  return `${((Date.parse(ended_at) - Date.parse(started_at)) / 1000).toFixed(1)} 秒`;
}

// #region shown-status-of
/** 这个步骤该显示成什么。还没有运行时返回 undefined */
export function shownStatus(run: Run | null, id: string): ShownStatus | undefined {
  const status = run?.nodes[id]?.status;
  return status === 'pending' && isEnded(run!) ? 'blocked' : status;
}
// #endregion shown-status-of
