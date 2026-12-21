import type {
  Stage12EventEnvelope,
  Stage12KnowledgePlan,
  Stage12RequestContext,
  Stage12RunStatus,
} from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AgentRun } from './agent.ts';
import { DesktopStore } from './desktop-store.ts';
import { EnterpriseStore } from './enterprise-store.ts';
import { BffError } from './errors.ts';
import { TaskStore } from './task-store.ts';

interface Workspace {
  id: string;
  name: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  title: string;
  createdAt: string;
}

export interface SessionRecord extends Session {
  upstreamSessionId: string | null;
}

export interface Run {
  id: string;
  sessionId: string;
  input: string;
  status: Stage12RunStatus;
  createdAt: string;
  lastSeq: number;
  knowledgePlan?: Stage12KnowledgePlan;
}

export interface RunRecord extends Omit<Run, 'knowledgePlan'> {
  requestId: string;
  knowledgeNote: 0 | 1;
}

export type RunSubmission = { input: string } | { knowledgeKey: string };

interface Reservation {
  sessionId: string;
  input: string;
  requestId: string;
  upstreamSessionId: string | null;
  runId: string | null;
  knowledgeKey: string | null;
}

export function terminal(status: Stage12RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

const schema = `
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    UNIQUE (tenant_id, subject_id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    workspaceId TEXT NOT NULL REFERENCES workspaces(id),
    title TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    upstreamSessionId TEXT UNIQUE
  );
  CREATE INDEX IF NOT EXISTS sessions_by_workspace ON sessions(workspaceId);
  CREATE TABLE IF NOT EXISTS session_requests (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    idempotency_key TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    PRIMARY KEY (workspace_id, idempotency_key)
  );
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES sessions(id),
    input TEXT NOT NULL,
    status TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    lastSeq INTEGER NOT NULL,
    requestId TEXT NOT NULL,
    knowledgeNote INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS runs_by_session ON runs(sessionId);
  CREATE TABLE IF NOT EXISTS run_requests (
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    key TEXT NOT NULL,
    sessionId TEXT NOT NULL REFERENCES sessions(id),
    input TEXT NOT NULL,
    requestId TEXT NOT NULL,
    upstreamSessionId TEXT,
    runId TEXT REFERENCES runs(id),
    knowledgeKey TEXT,
    PRIMARY KEY (tenant_id, subject_id, key)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pending_request_by_session
    ON run_requests(sessionId) WHERE runId IS NULL;
  CREATE TABLE IF NOT EXISTS events (
    run_id TEXT NOT NULL REFERENCES runs(id),
    seq INTEGER NOT NULL,
    envelope TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
  );
`;

export class Store {
  readonly #db: DatabaseSync;
  readonly tasks: TaskStore;
  readonly enterprise: EnterpriseStore;
  readonly desktop: DesktopStore;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA journal_mode = WAL');
      this.#transaction(() => {
        this.#db.exec(schema);
        // 保留 G2 的既有运行与待确认请求。
        if (
          !this.#db
            .prepare('PRAGMA table_info(runs)')
            .all()
            .some(({ name }) => name === 'knowledgeNote')
        ) {
          this.#db.exec('ALTER TABLE runs ADD COLUMN knowledgeNote INTEGER NOT NULL DEFAULT 0');
        }
        if (
          !this.#db
            .prepare('PRAGMA table_info(run_requests)')
            .all()
            .some(({ name }) => name === 'knowledgeKey')
        ) {
          this.#db.exec('ALTER TABLE run_requests ADD COLUMN knowledgeKey TEXT');
        }
      });
      this.tasks = new TaskStore(this.#db);
      this.enterprise = new EnterpriseStore(this.#db);
      this.desktop = new DesktopStore(this.#db);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  workspace(context: Stage12RequestContext): Workspace {
    const { tenantId, subjectId } = context;
    const select = this.#db.prepare(
      'SELECT id, name FROM workspaces WHERE tenant_id = ? AND subject_id = ?',
    );
    const existing = select.get(tenantId, subjectId);
    if (existing) return existing as unknown as Workspace;

    this.#db
      .prepare(
        `INSERT INTO workspaces (id, name, tenant_id, subject_id)
         VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, subject_id) DO NOTHING`,
      )
      .run(randomUUID(), '运营中心', tenantId, subjectId);
    return select.get(tenantId, subjectId) as unknown as Workspace;
  }

  ownsWorkspace(
    context: Pick<Stage12RequestContext, 'tenantId' | 'subjectId'>,
    id: string,
  ): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM workspaces WHERE id = ? AND tenant_id = ? AND subject_id = ?')
        .get(id, context.tenantId, context.subjectId) !== undefined
    );
  }

  listSessions(workspaceId: string): Session[] {
    return this.#db
      .prepare(
        'SELECT id, workspaceId, title, createdAt FROM sessions WHERE workspaceId = ? ORDER BY rowid',
      )
      .all(workspaceId) as unknown as Session[];
  }

  createSession(
    workspaceId: string,
    title: string,
    key?: string,
  ): { session: Session; created: boolean } {
    return this.#transaction(() => {
      if (key !== undefined) {
        const existing = this.#db
          .prepare(
            `SELECT s.id, s.workspaceId, s.title, s.createdAt
             FROM session_requests AS r JOIN sessions AS s ON s.id = r.session_id
             WHERE r.workspace_id = ? AND r.idempotency_key = ?`,
          )
          .get(workspaceId, key) as unknown as Session | undefined;
        if (existing) {
          if (existing.title !== title) {
            throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一条会话请求');
          }
          return { session: existing, created: false };
        }
      }

      const session = { id: randomUUID(), workspaceId, title, createdAt: new Date().toISOString() };
      this.#db
        .prepare('INSERT INTO sessions (id, workspaceId, title, createdAt) VALUES (?, ?, ?, ?)')
        .run(session.id, workspaceId, title, session.createdAt);
      if (key !== undefined) {
        this.#db
          .prepare(
            'INSERT INTO session_requests (workspace_id, idempotency_key, session_id) VALUES (?, ?, ?)',
          )
          .run(workspaceId, key, session.id);
      }
      return { session, created: true };
    });
  }

  findSession(context: Stage12RequestContext, id: string): SessionRecord | undefined {
    return this.#db
      .prepare(
        `SELECT s.* FROM sessions s JOIN workspaces w ON w.id = s.workspaceId
         WHERE s.id = ? AND w.tenant_id = ? AND w.subject_id = ?`,
      )
      .get(id, context.tenantId, context.subjectId) as unknown as SessionRecord | undefined;
  }

  listRuns(sessionId: string): RunRecord[] {
    return this.#db
      .prepare('SELECT * FROM runs WHERE sessionId = ? ORDER BY rowid')
      .all(sessionId) as unknown as RunRecord[];
  }

  findRun(context: Stage12RequestContext, id: string): RunRecord | undefined {
    return this.#db
      .prepare(
        `SELECT r.* FROM runs r
         JOIN sessions s ON s.id = r.sessionId JOIN workspaces w ON w.id = s.workspaceId
         WHERE r.id = ? AND w.tenant_id = ? AND w.subject_id = ?`,
      )
      .get(id, context.tenantId, context.subjectId) as unknown as RunRecord | undefined;
  }

  checkRunReservation(
    context: Stage12RequestContext,
    sessionId: string,
    key: string,
    submission: RunSubmission,
  ): Reservation | undefined {
    const existing = this.#db
      .prepare('SELECT * FROM run_requests WHERE tenant_id = ? AND subject_id = ? AND key = ?')
      .get(context.tenantId, context.subjectId, key) as unknown as Reservation | undefined;
    if (existing) {
      const sameInput =
        'input' in submission
          ? existing.knowledgeKey === null && existing.input === submission.input
          : existing.knowledgeKey === submission.knowledgeKey;
      if (existing.sessionId !== sessionId || !sameInput) {
        throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一条请求');
      }
      return existing;
    }
    if (
      this.#db
        .prepare('SELECT 1 FROM run_requests WHERE sessionId = ? AND runId IS NULL')
        .get(sessionId)
    ) {
      throw new BffError(
        409,
        'invalid_request',
        '会话有一笔结果待确认的创建请求，请用原幂等键重试',
        true,
        { reason: 'run_creation_pending' },
      );
    }
    return undefined;
  }

  reserveRun(
    context: Stage12RequestContext,
    sessionId: string,
    key: string,
    submission: RunSubmission,
    input: string,
  ): Reservation {
    const { tenantId, subjectId, requestId } = context;
    return this.#transaction(() => {
      const existing = this.checkRunReservation(context, sessionId, key, submission);
      if (existing) return existing;

      const session = this.findSession(context, sessionId);
      if (!session) throw new Error('创建运行前必须确认会话归属');
      const upstreamSessionId = session.upstreamSessionId;
      const knowledgeKey = 'knowledgeKey' in submission ? submission.knowledgeKey : null;
      this.#db
        .prepare(
          `INSERT INTO run_requests (tenant_id, subject_id, key, sessionId, input, requestId, upstreamSessionId, knowledgeKey)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          tenantId,
          subjectId,
          key,
          sessionId,
          input,
          requestId,
          upstreamSessionId,
          knowledgeKey,
        );
      return { sessionId, input, requestId, upstreamSessionId, runId: null, knowledgeKey };
    });
  }

  discardRunRequest(context: Stage12RequestContext, key: string): void {
    this.#db
      .prepare(
        'DELETE FROM run_requests WHERE tenant_id = ? AND subject_id = ? AND key = ? AND runId IS NULL',
      )
      .run(context.tenantId, context.subjectId, key);
  }

  recordRun(
    context: Stage12RequestContext,
    reservation: Reservation,
    key: string,
    agent: AgentRun,
  ): RunRecord {
    return this.#transaction(() => {
      const session = this.findSession(context, reservation.sessionId);
      if (
        !session ||
        (session.upstreamSessionId !== null &&
          session.upstreamSessionId !== agent.upstreamSessionId)
      ) {
        throw new Error('上游运行与会话的映射不一致');
      }
      const existingRun = this.findRun(context, agent.id);
      const knowledgeNote = reservation.knowledgeKey === null ? 0 : 1;
      if (
        existingRun &&
        (existingRun.sessionId !== session.id ||
          existingRun.input !== reservation.input ||
          existingRun.knowledgeNote !== knowledgeNote)
      ) {
        throw new Error('上游运行与本地记录不一致');
      }

      this.#db
        .prepare('UPDATE sessions SET upstreamSessionId = ? WHERE id = ?')
        .run(agent.upstreamSessionId, session.id);
      this.#db
        .prepare(
          `INSERT INTO runs (id, sessionId, input, status, createdAt, lastSeq, requestId, knowledgeNote)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        )
        .run(
          agent.id,
          session.id,
          reservation.input,
          agent.status,
          agent.createdAt,
          agent.lastSeq,
          reservation.requestId,
          knowledgeNote,
        );
      this.#db
        .prepare(
          'UPDATE run_requests SET runId = ? WHERE tenant_id = ? AND subject_id = ? AND key = ?',
        )
        .run(agent.id, context.tenantId, context.subjectId, key);
      const run = this.findRun(context, agent.id);
      if (!run) throw new Error('上游运行已绑定到其他主体');
      return this.updateRun(run, agent);
    });
  }

  updateRun(run: RunRecord, agent: AgentRun): RunRecord {
    if (run.id !== agent.id) throw new Error('上游返回了另一个运行');
    this.#updateProgress(run.id, agent.status, agent.lastSeq);
    return this.#db.prepare('SELECT * FROM runs WHERE id = ?').get(run.id) as unknown as RunRecord;
  }

  listEvents(runId: string, after: number, limit: number): Stage12EventEnvelope[] {
    const rows = this.#db
      .prepare('SELECT envelope FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .all(runId, after, limit);
    return rows.map((row) => JSON.parse(row.envelope as string) as Stage12EventEnvelope);
  }

  recordEvents(run: RunRecord, events: Stage12EventEnvelope[]): void {
    if (events.length === 0) return;
    const insert = this.#db.prepare(
      'INSERT INTO events (run_id, seq, envelope) VALUES (?, ?, ?) ON CONFLICT (run_id, seq) DO NOTHING',
    );
    this.#transaction(() => {
      for (const event of events) {
        if (event.runId !== run.id || event.requestId !== run.requestId) {
          throw new Error('上游事件与本地运行不一致');
        }
        insert.run(run.id, event.seq, JSON.stringify(event));
        switch (event.eventType) {
          case 'run.completed':
            this.#updateProgress(run.id, 'completed', event.seq);
            break;
          case 'run.failed':
            this.#updateProgress(run.id, 'failed', event.seq);
            break;
          case 'run.cancelled':
            this.#updateProgress(run.id, 'cancelled', event.seq);
            break;
        }
      }
    });
  }

  #updateProgress(id: string, status: Stage12RunStatus, seq: number): void {
    this.#db
      .prepare(
        `UPDATE runs SET status = ?, lastSeq = ?
         WHERE id = ? AND lastSeq <= ? AND status NOT IN ('completed', 'failed', 'cancelled')`,
      )
      .run(status, seq, id, seq);
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
