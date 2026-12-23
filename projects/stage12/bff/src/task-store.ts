import type {
  Stage12RequestContext,
  Stage12Task,
  Stage12TaskCreateRequest,
  Stage12TaskEvent,
} from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { BffError, quotaExceeded } from './errors.ts';
import { taskTraceId } from './task-protocol.ts';

export const MAX_UNFINISHED_TASKS = 32;
export const MAX_WORKSPACE_TASKS = 500;

export type TaskCommand = { kind: 'cancel' } | { kind: 'retry'; executionId: string; key: string };

export interface TaskRecord {
  id: string;
  submission: Stage12TaskCreateRequest;
  context: Stage12RequestContext;
  traceId: string;
  task: Stage12Task | null;
  prefix: Stage12TaskEvent[];
  events: Stage12TaskEvent[];
  agentAfter: number;
  callId: string | null;
  decision: 'approve' | 'reject' | null;
  decisionRecorded: boolean;
  authorized: boolean;
  dispatchStarted: boolean;
  /** 首次派发的毫秒时间戳。旧记录没有这个字段，从下一次派发算起。 */
  dispatchedAt?: number;
  command: TaskCommand | null;
  retries: Array<{ key: string; executionId: string }>;
  nextCheckAt: number;
  misses: number;
}

function decode(row: Record<string, unknown>): TaskRecord {
  return JSON.parse(row.state as string) as TaskRecord;
}

function needsReconcile(record: TaskRecord): boolean {
  switch (record.task?.status) {
    case 'failed':
    case 'rejected':
    case 'cancelled':
    case 'succeeded':
    case 'dead_letter':
      return record.command !== null;
    default:
      return true;
  }
}

export class TaskStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_requests (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        request_key TEXT NOT NULL,
        run_id TEXT UNIQUE,
        reconcile INTEGER NOT NULL,
        state TEXT NOT NULL,
        UNIQUE (workspace_id, request_key)
      );
      CREATE INDEX IF NOT EXISTS tasks_by_workspace ON task_requests(workspace_id);
      CREATE INDEX IF NOT EXISTS tasks_to_reconcile ON task_requests(id) WHERE reconcile = 1;
    `);
  }

  reserve(
    submission: Stage12TaskCreateRequest,
    context: Stage12RequestContext,
    key: string,
  ): { record: TaskRecord; created: boolean } {
    const row = this.#db
      .prepare('SELECT state FROM task_requests WHERE workspace_id = ? AND request_key = ?')
      .get(submission.workspaceId, key);
    if (row) {
      const record = decode(row);
      const { title, description, scenario } = record.submission;
      if (
        title !== submission.title ||
        description !== submission.description ||
        scenario !== submission.scenario
      ) {
        throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一项工单计划');
      }
      return { record, created: false };
    }
    this.#checkQuota(submission.workspaceId, context);
    const record: TaskRecord = {
      id: randomUUID(),
      submission,
      context: {
        tenantId: context.tenantId,
        subjectId: context.subjectId,
        requestId: context.requestId,
        scopes: ['runs:read', 'runs:write'],
      },
      traceId: taskTraceId(context.traceparent),
      task: null,
      prefix: [],
      events: [],
      agentAfter: 0,
      callId: null,
      decision: null,
      decisionRecorded: false,
      authorized: false,
      dispatchStarted: false,
      command: null,
      retries: [],
      nextCheckAt: 0,
      misses: 0,
    };
    this.#db
      .prepare(
        `INSERT INTO task_requests (id, workspace_id, request_key, reconcile, state)
         VALUES (?, ?, ?, 1, ?)`,
      )
      .run(record.id, submission.workspaceId, key, JSON.stringify(record));
    return { record, created: true };
  }

  #checkQuota(workspaceId: string, { tenantId, subjectId }: Stage12RequestContext): void {
    const { unfinished } = this.#db
      .prepare(
        `SELECT COUNT(*) AS unfinished FROM task_requests r JOIN workspaces w ON w.id = r.workspace_id
         WHERE r.reconcile = 1 AND w.tenant_id = ? AND w.subject_id = ?`,
      )
      .get(tenantId, subjectId) as { unfinished: number };
    if (unfinished >= MAX_UNFINISHED_TASKS) {
      throw quotaExceeded(
        'tasks',
        MAX_UNFINISHED_TASKS,
        `未结束的工单计划已达 ${MAX_UNFINISHED_TASKS} 个，请先处理或取消一些`,
      );
    }
    const { total } = this.#db
      .prepare('SELECT COUNT(*) AS total FROM task_requests WHERE workspace_id = ?')
      .get(workspaceId) as { total: number };
    if (total >= MAX_WORKSPACE_TASKS) {
      throw quotaExceeded(
        'workspace_tasks',
        MAX_WORKSPACE_TASKS,
        `一个工作区最多有 ${MAX_WORKSPACE_TASKS} 个工单计划，请换一个工作区`,
      );
    }
  }

  save(record: TaskRecord): void {
    this.#db
      .prepare('UPDATE task_requests SET run_id = ?, reconcile = ?, state = ? WHERE id = ?')
      .run(
        record.task?.runId ?? null,
        Number(needsReconcile(record)),
        JSON.stringify(record),
        record.id,
      );
  }

  discardPending(record: TaskRecord): void {
    this.#db.prepare('DELETE FROM task_requests WHERE id = ? AND run_id IS NULL').run(record.id);
  }

  get(id: string): TaskRecord | undefined {
    const row = this.#db.prepare('SELECT state FROM task_requests WHERE id = ?').get(id);
    return row && decode(row);
  }

  find(
    context: Pick<Stage12RequestContext, 'tenantId' | 'subjectId'>,
    runId: string,
  ): TaskRecord | undefined {
    const row = this.#db
      .prepare(
        `SELECT r.state FROM task_requests r JOIN workspaces w ON w.id = r.workspace_id
         WHERE r.run_id = ? AND w.tenant_id = ? AND w.subject_id = ?`,
      )
      .get(runId, context.tenantId, context.subjectId);
    return row && decode(row);
  }

  list(workspaceId: string): TaskRecord[] {
    return this.#db
      .prepare(
        `SELECT state FROM task_requests
         WHERE workspace_id = ? AND run_id IS NOT NULL
         ORDER BY json_extract(state, '$.task.createdAt') DESC, rowid DESC`,
      )
      .all(workspaceId)
      .map(decode);
  }

  pending(): string[] {
    return this.#db
      .prepare('SELECT id FROM task_requests WHERE reconcile = 1 ORDER BY rowid')
      .all()
      .map(({ id }) => id as string);
  }
}
