import type { App } from '../app.ts';
import { now } from '../clock.ts';
import { listUnfinishedRunIds } from '../store/runs.ts';
import { closeUnfinishedToolCalls } from '../store/tool-calls.ts';

// region 启动时处理未结束的任务
/**
 * 上次退出时还没结束的任务，执行进度只在当时的内存里，已经无法继续。
 * 统一标记为失败并写入 run.failed，客户端重连事件流时能看到明确的结局。
 */
export function recoverUnfinishedRuns(app: App): number {
  const ids = listUnfinishedRunIds(app.db);
  for (const id of ids) {
    // 等待确认、执行到一半的工具调用也一起收尾，和任务的终态在同一个事务里提交
    app.events.finish(
      id,
      {
        status: 'failed',
        error: { code: 'server_restarted', message: '服务在任务结束前重启，任务已中止' },
      },
      () => closeUnfinishedToolCalls(app.db, id, 'server_restarted', now()),
    );
  }
  return ids.length;
}
// endregion 启动时处理未结束的任务
