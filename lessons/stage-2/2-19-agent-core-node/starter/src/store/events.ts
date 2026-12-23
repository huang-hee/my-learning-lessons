/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import { todo } from '../todo.ts';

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

// 第 1 步 存储：事件的读写

/**
 * 序号取任务的 last_seq + 1，写入事件，并把任务的 last_seq 更新为新序号。
 * 调用方会在事务里调用它。
 */
export function insertEvent(
  db: Database,
  runId: string,
  type: EventType,
  data: Record<string, unknown>,
  createdAt: string,
): RunEvent {
  return todo(1, '实现 store/events.ts 的 insertEvent');
}

/** 序号大于 afterSeq 的事件，按序号升序，最多 limit 条。 */
export function listEventsAfter(
  db: Database,
  runId: string,
  afterSeq: number,
  limit: number,
): RunEvent[] {
  return todo(1, '实现 store/events.ts 的 listEventsAfter');
}
