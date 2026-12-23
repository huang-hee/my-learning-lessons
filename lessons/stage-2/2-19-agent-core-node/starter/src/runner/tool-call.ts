/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { ModelToolCall } from '../llm/accumulator.ts';
import type { Run } from '../store/runs.ts';
import { todo } from '../todo.ts';
import type { ExecutorDeps } from './executor.ts';

/** continue：拿到了工具结果（成功或失败），content 交给模型；stop：任务已结束，不再继续。 */
export type ToolCallOutcome = { kind: 'continue'; content: string } | { kind: 'stop' };

/*
 * 第 5 步 工具与确认：处理一个工具调用
 *
 * 1. 生成 call_id（ids.ts 的 newId('call')），登记调用并写 tool.requested；参数不是 JSON 对象时 arguments 为 null、带 raw_arguments。
 * 2. 参数不合法 → tool.failed（invalid_tool_arguments）；工具不存在 → tool.failed（unknown_tool）。
 * 3. 需要确认的工具：写 tool.approval_required，任务进入 waiting_approval，
 *    用 activeRuns.waitForApproval 等待决定；reject → tool.failed（tool_rejected）。
 * 4. 执行工具（超时 config.toolTimeoutMs，工具不响应 signal 时到时间也不再等它）：成功写 tool.completed；工具出错（tools/types.ts 的 ToolError）
 *    → tool.failed（tool_error）；超时 → tool.failed（tool_timeout）后任务 failed（tool_timeout），返回 stop。
 *    工具返回 { result, persist? }（tools/types.ts 的 ToolOutput），要写数据库的工具把写入放在 persist 里：
 *    它和 tool.completed、tool 消息在同一个事务里执行，任务已经结束时都不写。
 * 5. 每个结果（成功或失败）都写一条 tool 消息，content 是交给模型的 JSON：成功为结果对象，失败为 { error }。
 * 除超时外，失败都返回 continue，任务继续。
 */
export function processToolCall(
  deps: ExecutorDeps,
  run: Run,
  call: ModelToolCall,
  signal: AbortSignal,
): Promise<ToolCallOutcome> {
  return todo(5, '实现 runner/tool-call.ts 的 processToolCall');
}
