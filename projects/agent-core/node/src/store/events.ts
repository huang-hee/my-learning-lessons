import type { Database } from '../db/database.ts';
import { integer, text, type Row } from '../db/rows.ts';

export type EventType =
  | 'run.started'
  | 'message.delta'
  | 'message.completed'
  | 'tool.requested'
  | 'tool.approval_required'
  | 'tool.approval_resolved'
  | 'tool.completed'
  | 'tool.failed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled';

export interface RunEvent {
  runId: string;
  seq: number;
  type: EventType;
  data: Record<string, unknown>;
  createdAt: string;
}

export function isTerminalEvent(type: EventType): boolean {
  return type === 'run.completed' || type === 'run.failed' || type === 'run.cancelled';
}

// region 写事件
/**
 * 序号取任务的 last_seq + 1，并在同一条路径里把 last_seq 更新为新序号。
 * 调用方必须在事务里调用，保证「读 last_seq、写事件、更新 last_seq」不会被别的写入打断。
 */
export function insertEvent(
  db: Database,
  runId: string,
  type: EventType,
  data: Record<string, unknown>,
  createdAt: string,
): RunEvent {
  const row = db.prepare('SELECT last_seq FROM runs WHERE id = ?').get(runId);
  if (row === undefined) throw new Error(`任务不存在：${runId}`);
  const seq = integer(row, 'last_seq') + 1;

  db.prepare('INSERT INTO events (run_id, seq, type, data, created_at) VALUES (?, ?, ?, ?, ?)').run(
    runId,
    seq,
    type,
    JSON.stringify(data),
    createdAt,
  );
  db.prepare('UPDATE runs SET last_seq = ?, updated_at = ? WHERE id = ?').run(
    seq,
    createdAt,
    runId,
  );
  return { runId, seq, type, data, createdAt };
}
// endregion 写事件

export function listEventsAfter(
  db: Database,
  runId: string,
  afterSeq: number,
  limit: number,
): RunEvent[] {
  return db
    .prepare('SELECT * FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?')
    .all(runId, afterSeq, limit)
    .map(toEvent);
}

function toEvent(row: Row): RunEvent {
  return {
    runId: text(row, 'run_id'),
    seq: integer(row, 'seq'),
    type: text(row, 'type') as EventType,
    data: JSON.parse(text(row, 'data')) as Record<string, unknown>,
    createdAt: text(row, 'created_at'),
  };
}
