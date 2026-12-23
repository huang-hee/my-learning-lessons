/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export type TerminalStatus = 'completed' | 'failed' | 'cancelled';

export interface RunError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface Run {
  id: string;
  owner: string;
  sessionId: string;
  status: RunStatus;
  input: string;
  output: string | null;
  error: RunError | null;
  lastSeq: number;
  steps: number;
  idempotencyKey: string | null;
  requestHash: string | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface NewRun {
  id: string;
  owner: string;
  sessionId: string;
  input: string;
  idempotencyKey: string | null;
  requestHash: string | null;
  createdAt: string;
}

/** 终态的任务不再变化，状态和事件都一样。 */
export function isTerminal(status: RunStatus): status is TerminalStatus {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

// 第 1 步 存储：任务的读写

/** 新任务的状态是 queued，last_seq 和 steps 都是 0。 */
export function insertRun(db: Database, run: NewRun): void {
  todo(1, '实现 store/runs.ts 的 insertRun');
}

/** 按 id 和归属一起查：别人的任务和不存在的任务对调用方来说没有区别。 */
export function findRun(db: Database, id: string, owner: string): Run | undefined {
  return todo(1, '实现 store/runs.ts 的 findRun');
}

/** 执行器内部使用，不检查归属；任务不存在时抛错。 */
export function getRun(db: Database, id: string): Run {
  return todo(1, '实现 store/runs.ts 的 getRun');
}

export function findRunByIdempotencyKey(
  db: Database,
  owner: string,
  idempotencyKey: string,
): Run | undefined {
  return todo(1, '实现 store/runs.ts 的 findRunByIdempotencyKey');
}

/** 会话里是否有 queued、running、waiting_approval 的任务。 */
export function hasUnfinishedRun(db: Database, sessionId: string): boolean {
  return todo(1, '实现 store/runs.ts 的 hasUnfinishedRun');
}

export function listUnfinishedRunIds(db: Database): string[] {
  return todo(1, '实现 store/runs.ts 的 listUnfinishedRunIds');
}

/** 只在任务当前处于 from 状态时改成 to，返回是否真的改了。 */
export function changeStatus(
  db: Database,
  id: string,
  from: RunStatus,
  to: RunStatus,
  updatedAt: string,
): boolean {
  return todo(1, '实现 store/runs.ts 的 changeStatus');
}

export function incrementSteps(db: Database, id: string, updatedAt: string): void {
  todo(1, '实现 store/runs.ts 的 incrementSteps');
}

export type RunOutcome =
  | { status: 'completed'; output: string; truncated?: boolean }
  | { status: 'failed'; error: RunError }
  | { status: 'cancelled' };

/**
 * 只在任务还没结束时写入终态（状态、输出或错误、ended_at），返回是否写成功。
 * 取消和完成可能同时发生，只有先执行的一方会成功。
 */
export function finishRun(db: Database, id: string, outcome: RunOutcome, endedAt: string): boolean {
  return todo(1, '实现 store/runs.ts 的 finishRun');
}
