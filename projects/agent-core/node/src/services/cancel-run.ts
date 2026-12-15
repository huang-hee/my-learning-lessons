import type { App } from '../app.ts';
import { notFound } from '../http/errors.ts';
import { now } from '../clock.ts';
import { findRun, getRun, isTerminal, type Run } from '../store/runs.ts';
import { closeUnfinishedToolCalls } from '../store/tool-calls.ts';

// region 取消任务
/**
 * 先写终态，再通知执行器停下：终态写成功的那一刻任务就算取消了，
 * 执行器之后想再写事件都会被拒绝，不会出现「取消后又冒出新事件」。
 * 已结束的任务什么都不做，返回当前状态，所以重复取消是安全的。
 */
export function cancelRun(app: App, owner: string, runId: string): Run {
  const run = findRun(app.db, runId, owner);
  if (run === undefined) throw notFound('任务');
  if (isTerminal(run.status)) return run;

  // 还在等待确认或执行中的工具调用一起收尾，和任务的终态在同一个事务里提交
  app.events.finish(runId, { status: 'cancelled' }, () =>
    closeUnfinishedToolCalls(app.db, runId, 'run_cancelled', now()),
  );
  app.activeRuns.abort(runId);
  return getRun(app.db, runId);
}
// endregion 取消任务
