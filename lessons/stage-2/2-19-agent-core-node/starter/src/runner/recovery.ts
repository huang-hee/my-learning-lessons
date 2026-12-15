/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { App } from '../app.ts';

/*
 * 第 4 步 执行器：启动时处理未结束的任务
 *
 * 上次退出时没结束的任务（queued、running、waiting_approval）无法继续，
 * 统一用 app.events.finish 标记为 failed，错误码 server_restarted；同一个事务里用
 * store/tool-calls.ts 的 closeUnfinishedToolCalls 把这些任务里没有结果的工具调用一并收尾。返回处理的任务数。
 */
export function recoverUnfinishedRuns(app: App): number {
  // 第 4 步之前什么都不做
  return 0;
}
