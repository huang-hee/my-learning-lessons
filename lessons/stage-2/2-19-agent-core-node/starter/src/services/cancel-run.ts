/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { App } from '../app.ts';
import type { Run } from '../store/runs.ts';
import { todo } from '../todo.ts';

/*
 * 第 6 步 取消：POST /v1/runs/:runId/cancel
 *
 * 不存在或不属于 owner → 404；已结束的任务直接返回当前状态。
 * 否则先写终态（app.events.finish，status 为 cancelled，同一个事务里用 closeUnfinishedToolCalls
 * 把没有结果的工具调用一并收尾），再 app.activeRuns.abort 通知执行器停下，
 * 返回取消后的任务。想一想：为什么要先写终态、再通知执行器？
 */
export function cancelRun(app: App, owner: string, runId: string): Run {
  return todo(6, '实现 services/cancel-run.ts 的 cancelRun');
}
