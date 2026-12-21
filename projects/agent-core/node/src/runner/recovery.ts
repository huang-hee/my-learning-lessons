import type { App } from '../app.ts';
import { now } from '../clock.ts';
import { getRun, listUnfinishedRunIds } from '../store/runs.ts';
import { closeUnfinishedToolCalls } from '../store/tool-calls.ts';
import { taskTicketPlanOf } from '../tools/request-ticket.ts';

// region 启动时处理未结束的任务
/**
 * 工单计划从持久化审批继续。普通任务的执行进度只在内存里，
 * 重启后标记为失败并写入 run.failed，让客户端重连时看到明确的结局。
 */
export function recoverUnfinishedRuns(app: App): number {
  const ids = listUnfinishedRunIds(app.db);
  let interrupted = 0;
  for (const id of ids) {
    const run = getRun(app.db, id);
    if (run.agentSnapshot === null && taskTicketPlanOf(run.input) !== undefined) {
      app.executor.recoverTaskTicket(id);
      continue;
    }
    // 等待确认、执行到一半的工具调用也一起收尾，和任务的终态在同一个事务里提交
    app.events.finish(
      id,
      {
        status: 'failed',
        error: { code: 'server_restarted', message: '服务在任务结束前重启，任务已中止' },
      },
      () => closeUnfinishedToolCalls(app.db, id, 'server_restarted', now()),
    );
    interrupted += 1;
  }
  return interrupted;
}
// endregion 启动时处理未结束的任务
