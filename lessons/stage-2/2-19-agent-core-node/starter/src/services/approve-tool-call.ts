/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { App } from '../app.ts';
import type { Run } from '../store/runs.ts';
import { todo } from '../todo.ts';

/*
 * 第 5 步 工具与确认：POST /v1/runs/:runId/approvals/:callId
 *
 * 按规格的顺序检查（spec/README.md「确认工具调用」）：
 * 任务或调用不存在 → 404；请求体不合法 → 400；已有决定：相同返回当前任务，不同 → 409 approval_conflict；
 * 任务没在等这个调用（activeRuns.isWaitingFor）→ 409 run_not_waiting_approval；
 * approve 带的参数不合法 → 422 invalid_tool_arguments。
 * 通过后在一个事务里记录决定、任务回到 running、写 tool.approval_resolved，
 * 再用 activeRuns.deliverApproval 把决定交给正在等待的执行器。
 */
export function approveToolCall(
  app: App,
  owner: string,
  runId: string,
  callId: string,
  body: Record<string, unknown>,
): Run {
  return todo(5, '实现 services/approve-tool-call.ts 的 approveToolCall');
}
