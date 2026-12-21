import type { Database } from '../db/database.ts';
import { nullableText, text, type Row } from '../db/rows.ts';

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

// region 工具调用
export function insertToolCall(
  db: Database,
  call: { id: string; runId: string; name: string; arguments: string; createdAt: string },
): void {
  db.prepare(
    `INSERT INTO tool_calls (id, run_id, name, arguments, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'requested', ?, ?)`,
  ).run(call.id, call.runId, call.name, call.arguments, call.createdAt, call.createdAt);
}

export function findToolCall(db: Database, runId: string, id: string): ToolCall | undefined {
  const row = db.prepare('SELECT * FROM tool_calls WHERE run_id = ? AND id = ?').get(runId, id);
  return row === undefined ? undefined : toToolCall(row);
}

export function findToolCallByName(
  db: Database,
  runId: string,
  name: string,
): ToolCall | undefined {
  const row = db.prepare('SELECT * FROM tool_calls WHERE run_id = ? AND name = ?').get(runId, name);
  return row === undefined ? undefined : toToolCall(row);
}

export function setToolCallStatus(
  db: Database,
  id: string,
  status: ToolCallStatus,
  updatedAt: string,
): void {
  db.prepare('UPDATE tool_calls SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    updatedAt,
    id,
  );
}

export function recordDecision(
  db: Database,
  id: string,
  decision: Decision,
  finalArguments: string,
  updatedAt: string,
): void {
  db.prepare(
    'UPDATE tool_calls SET decision = ?, status = ?, arguments = ?, updated_at = ? WHERE id = ?',
  ).run(decision, decision === 'approve' ? 'approved' : 'rejected', finalArguments, updatedAt, id);
}

export function recordToolResult(
  db: Database,
  id: string,
  outcome: { status: 'completed'; result: string } | { status: 'failed'; errorCode: string },
  updatedAt: string,
): void {
  db.prepare(
    'UPDATE tool_calls SET status = ?, result = ?, error_code = ?, updated_at = ? WHERE id = ?',
  ).run(
    outcome.status,
    outcome.status === 'completed' ? outcome.result : null,
    outcome.status === 'failed' ? outcome.errorCode : null,
    updatedAt,
    id,
  );
}
/**
 * 任务结束时还没有结果的调用（已登记、等待确认、已同意但没执行完）一并收尾为 failed，
 * 让工具调用的状态和任务保持一致，不留下「任务已结束、调用还在等待确认」的数据。
 */
export function closeUnfinishedToolCalls(
  db: Database,
  runId: string,
  errorCode: string,
  updatedAt: string,
): void {
  db.prepare(
    `UPDATE tool_calls SET status = 'failed', error_code = ?, updated_at = ?
     WHERE run_id = ? AND status IN ('requested', 'waiting_approval', 'approved')`,
  ).run(errorCode, updatedAt, runId);
}
// endregion 工具调用

function toToolCall(row: Row): ToolCall {
  return {
    id: text(row, 'id'),
    runId: text(row, 'run_id'),
    name: text(row, 'name'),
    arguments: text(row, 'arguments'),
    status: text(row, 'status') as ToolCallStatus,
    decision: nullableText(row, 'decision') as Decision | null,
  };
}
