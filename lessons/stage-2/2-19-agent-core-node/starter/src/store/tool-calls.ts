/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

export type ToolCallStatus =
  'requested' | 'waiting_approval' | 'approved' | 'rejected' | 'completed' | 'failed';

export type Decision = 'approve' | 'reject';

export interface ToolCall {
  id: string;
  runId: string;
  name: string;
  /** 模型给出的参数原文；用户 approve 时带了新参数则是新参数的 JSON。 */
  arguments: string;
  status: ToolCallStatus;
  decision: Decision | null;
}

// 第 1 步 存储：工具调用的读写

/** 新调用的状态是 requested。 */
export function insertToolCall(
  db: Database,
  call: { id: string; runId: string; name: string; arguments: string; createdAt: string },
): void {
  todo(1, '实现 store/tool-calls.ts 的 insertToolCall');
}

export function findToolCall(db: Database, runId: string, id: string): ToolCall | undefined {
  return todo(1, '实现 store/tool-calls.ts 的 findToolCall');
}

export function setToolCallStatus(
  db: Database,
  id: string,
  status: ToolCallStatus,
  updatedAt: string,
): void {
  todo(1, '实现 store/tool-calls.ts 的 setToolCallStatus');
}

/** 记录用户的决定：approve 时状态为 approved，reject 时为 rejected，并保存最终参数。 */
export function recordDecision(
  db: Database,
  id: string,
  decision: Decision,
  finalArguments: string,
  updatedAt: string,
): void {
  todo(1, '实现 store/tool-calls.ts 的 recordDecision');
}

/**
 * 任务结束时还没有结果的调用（requested、waiting_approval、approved）一并改为 failed，
 * error_code 记为 errorCode，让工具调用的状态和任务保持一致。
 */
export function closeUnfinishedToolCalls(
  db: Database,
  runId: string,
  errorCode: string,
  updatedAt: string,
): void {
  todo(1, '实现 store/tool-calls.ts 的 closeUnfinishedToolCalls');
}

export function recordToolResult(
  db: Database,
  id: string,
  outcome: { status: 'completed'; result: string } | { status: 'failed'; errorCode: string },
  updatedAt: string,
): void {
  todo(1, '实现 store/tool-calls.ts 的 recordToolResult');
}
