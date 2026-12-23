import type { Stage12AgentSnapshot } from '../../../../../packages/contracts/src/agent-project.ts';
import { readStoredSnapshot } from '../agent-snapshot.ts';
import type { Database } from '../db/database.ts';
import { integer, nullableText, text, type Row } from '../db/rows.ts';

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
  agentSnapshot: Stage12AgentSnapshot | null;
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
  agentSnapshot: Stage12AgentSnapshot | null;
  idempotencyKey: string | null;
  requestHash: string | null;
  createdAt: string;
}

/** 终态的任务不再变化，状态和事件都一样。 */
export function isTerminal(status: RunStatus): status is TerminalStatus {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

// 写进 SQL 的终态列表，与 isTerminal 保持一致
const TERMINAL_SQL = "('completed','failed','cancelled')";

// region 任务的读写
export function insertRun(db: Database, run: NewRun): void {
  db.prepare(
    `INSERT INTO runs (id, owner, session_id, status, input, agent_snapshot, idempotency_key, request_hash, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
  ).run(
    run.id,
    run.owner,
    run.sessionId,
    run.input,
    run.agentSnapshot === null ? null : JSON.stringify(run.agentSnapshot),
    run.idempotencyKey,
    run.requestHash,
    run.createdAt,
    run.createdAt,
  );
}

/** 按 id 和归属一起查：别人的任务和不存在的任务对调用方来说没有区别。 */
export function findRun(db: Database, id: string, owner: string): Run | undefined {
  const row = db.prepare('SELECT * FROM runs WHERE id = ? AND owner = ?').get(id, owner);
  return row === undefined ? undefined : toRun(row);
}

/** 执行器内部使用：执行器只处理已经通过归属检查创建的任务。 */
export function getRun(db: Database, id: string): Run {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id);
  if (row === undefined) throw new Error(`任务不存在：${id}`);
  return toRun(row);
}

export function findRunByIdempotencyKey(
  db: Database,
  owner: string,
  idempotencyKey: string,
): Run | undefined {
  const row = db
    .prepare('SELECT * FROM runs WHERE owner = ? AND idempotency_key = ?')
    .get(owner, idempotencyKey);
  return row === undefined ? undefined : toRun(row);
}

export function hasUnfinishedRun(db: Database, sessionId: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM runs WHERE session_id = ? AND status NOT IN ${TERMINAL_SQL} LIMIT 1`)
    .get(sessionId);
  return row !== undefined;
}

export function listUnfinishedRunIds(db: Database): string[] {
  return db
    .prepare(`SELECT id FROM runs WHERE status NOT IN ${TERMINAL_SQL} ORDER BY created_at`)
    .all()
    .map((row) => text(row, 'id'));
}

/**
 * 只在任务当前处于 from 状态时改成 to，返回是否真的改了。
 * 带条件更新是为了处理并发：比如取消先发生，执行器再想把它改成 running 就不会成功。
 */
export function changeStatus(
  db: Database,
  id: string,
  from: RunStatus,
  to: RunStatus,
  updatedAt: string,
): boolean {
  const result = db
    .prepare('UPDATE runs SET status = ?, updated_at = ? WHERE id = ? AND status = ?')
    .run(to, updatedAt, id, from);
  return Number(result.changes) === 1;
}

export function incrementSteps(db: Database, id: string, updatedAt: string): void {
  db.prepare('UPDATE runs SET steps = steps + 1, updated_at = ? WHERE id = ?').run(updatedAt, id);
}
// endregion 任务的读写

// region 写终态
export type RunOutcome =
  | { status: 'completed'; output: string; truncated?: boolean }
  | { status: 'failed'; error: RunError }
  | { status: 'cancelled' };

/**
 * 只在任务还没结束时写入终态，返回是否写成功。
 * 取消和完成可能同时发生，两边都调用这里，只有先执行的一方会成功，
 * 成功的一方才写终态事件，保证每个任务恰好有一个终态事件。
 */
export function finishRun(db: Database, id: string, outcome: RunOutcome, endedAt: string): boolean {
  const output = outcome.status === 'completed' ? outcome.output : null;
  const error = outcome.status === 'failed' ? outcome.error : null;
  const result = db
    .prepare(
      `UPDATE runs
       SET status = ?, output = ?, error_code = ?, error_message = ?, error_details = ?,
           updated_at = ?, ended_at = ?
       WHERE id = ? AND status NOT IN ${TERMINAL_SQL}`,
    )
    .run(
      outcome.status,
      output,
      error?.code ?? null,
      error?.message ?? null,
      error?.details === undefined ? null : JSON.stringify(error.details),
      endedAt,
      endedAt,
      id,
    );
  return Number(result.changes) === 1;
}
// endregion 写终态

function toRun(row: Row): Run {
  const errorCode = nullableText(row, 'error_code');
  const details = nullableText(row, 'error_details');
  const rawSnapshot = nullableText(row, 'agent_snapshot');
  const agentSnapshot = rawSnapshot === null ? null : readStoredSnapshot(JSON.parse(rawSnapshot));
  if (agentSnapshot === undefined) throw new TypeError('任务的 Agent 快照无效');
  return {
    id: text(row, 'id'),
    owner: text(row, 'owner'),
    sessionId: text(row, 'session_id'),
    status: text(row, 'status') as RunStatus,
    input: text(row, 'input'),
    agentSnapshot,
    output: nullableText(row, 'output'),
    error:
      errorCode === null
        ? null
        : {
            code: errorCode,
            message: nullableText(row, 'error_message') ?? '',
            ...(details === null
              ? {}
              : { details: JSON.parse(details) as Record<string, unknown> }),
          },
    lastSeq: integer(row, 'last_seq'),
    steps: integer(row, 'steps'),
    idempotencyKey: nullableText(row, 'idempotency_key'),
    requestHash: nullableText(row, 'request_hash'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
    endedAt: nullableText(row, 'ended_at'),
  };
}
