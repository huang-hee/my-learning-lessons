import type {
  Stage12AgentSnapshot,
  Stage12EventEnvelope,
  Stage12KnowledgePlan,
  Stage12RequestContext,
  Stage12RunStatus,
  Stage12Workspace,
} from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ProjectStore } from './agent-project-store.ts';
import type { AgentRun } from './agent.ts';
import { DesktopStore } from './desktop-store.ts';
import { EnterpriseStore } from './enterprise-store.ts';
import { BffError, quotaExceeded } from './errors.ts';
import { TaskStore } from './task-store.ts';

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
  agentSnapshot?: Stage12AgentSnapshot;
}

export interface RunRecord extends Omit<Run, 'knowledgePlan' | 'agentSnapshot'> {
  requestId: string;
  knowledgeNote: 0 | 1;
  agentSnapshot: string | null;
}

export type RunSubmission = { input: string; projectId?: string } | { knowledgeKey: string };

export const MAX_WORKSPACES = 20;
export const MAX_WORKSPACE_SESSIONS = 500;
export const MAX_SESSION_RUNS = 100;

export interface PendingRun {
  key: string;
  context: Stage12RequestContext;
  reservation: Reservation;
}

export interface Reservation {
  sessionId: string;
  input: string;
  requestId: string;
  upstreamSessionId: string | null;
  runId: string | null;
  knowledgeKey: string | null;
  agentSnapshot: string | null;
}

export function terminal(status: Stage12RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

const DEFAULT_WORKSPACE = '运营中心';

const workspaceColumns = `
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    UNIQUE (tenant_id, subject_id, name)
`;

const schema = `
  CREATE TABLE IF NOT EXISTS workspaces (${workspaceColumns});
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
    knowledgeNote INTEGER NOT NULL DEFAULT 0,
    agentSnapshot TEXT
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
    agentSnapshot TEXT,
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
  readonly projects: ProjectStore;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA journal_mode = WAL');
      this.#migrate();
      this.tasks = new TaskStore(this.#db);
      this.enterprise = new EnterpriseStore(this.#db);
      this.desktop = new DesktopStore(this.#db);
      this.projects = new ProjectStore(this.#db);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  #migrate(): void {
    // 先替换父表，再检查子表引用。旧工作区 ID 保持原值。
    this.#db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.#transaction(() => {
        const firstMigration = this.#db.prepare('PRAGMA user_version').get()?.user_version === 0;
        const oldWorkspaces = this.#db
          .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'workspaces'")
          .get();
        this.#db.exec(schema);
        if (firstMigration && oldWorkspaces) {
          this.#db.exec(`
            CREATE TABLE workspaces_new (${workspaceColumns});
            INSERT INTO workspaces_new (id, name, tenant_id, subject_id)
              SELECT id, name, tenant_id, subject_id FROM workspaces ORDER BY rowid;
            DROP TABLE workspaces;
            ALTER TABLE workspaces_new RENAME TO workspaces;
          `);
          if (this.#db.prepare('PRAGMA foreign_key_check').get()) {
            throw new Error('工作区迁移后的外键检查失败');
          }
        }
        if (firstMigration) this.#db.exec('PRAGMA user_version = 1');

        const runColumns = this.#db.prepare('PRAGMA table_info(runs)').all();
        const requestColumns = this.#db.prepare('PRAGMA table_info(run_requests)').all();
        if (!runColumns.some(({ name }) => name === 'knowledgeNote')) {
          this.#db.exec('ALTER TABLE runs ADD COLUMN knowledgeNote INTEGER NOT NULL DEFAULT 0');
        }
        if (!runColumns.some(({ name }) => name === 'agentSnapshot')) {
          this.#db.exec('ALTER TABLE runs ADD COLUMN agentSnapshot TEXT');
        }
        if (!requestColumns.some(({ name }) => name === 'knowledgeKey')) {
          this.#db.exec('ALTER TABLE run_requests ADD COLUMN knowledgeKey TEXT');
        }
        if (!requestColumns.some(({ name }) => name === 'agentSnapshot')) {
          this.#db.exec('ALTER TABLE run_requests ADD COLUMN agentSnapshot TEXT');
        }
      });
    } finally {
      this.#db.exec('PRAGMA foreign_keys = ON');
    }
  }

  workspace(context: Stage12RequestContext): Stage12Workspace {
    const { tenantId, subjectId } = context;
    const select = this.#db.prepare(
      'SELECT id, name FROM workspaces WHERE tenant_id = ? AND subject_id = ? AND name = ?',
    );
    const existing = select.get(tenantId, subjectId, DEFAULT_WORKSPACE);
    if (existing) return existing as unknown as Stage12Workspace;

    this.#db
      .prepare(
        `INSERT INTO workspaces (id, name, tenant_id, subject_id)
         VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, subject_id, name) DO NOTHING`,
      )
      .run(randomUUID(), DEFAULT_WORKSPACE, tenantId, subjectId);
    return select.get(tenantId, subjectId, DEFAULT_WORKSPACE) as unknown as Stage12Workspace;
  }

  listWorkspaces(context: Stage12RequestContext): Stage12Workspace[] {
    this.workspace(context);
    return this.#db
      .prepare(
        `SELECT id, name FROM workspaces WHERE tenant_id = ? AND subject_id = ?
         ORDER BY (name = ?) DESC, rowid`,
      )
      .all(context.tenantId, context.subjectId, DEFAULT_WORKSPACE) as unknown as Stage12Workspace[];
  }

  createWorkspace(context: Stage12RequestContext, name: string): Stage12Workspace {
    return this.#transaction(() => {
      const workspace = this.#db
        .prepare(
          `INSERT INTO workspaces (id, name, tenant_id, subject_id)
           VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, subject_id, name) DO NOTHING
           RETURNING id, name`,
        )
        .get(randomUUID(), name, context.tenantId, context.subjectId);
      if (!workspace) throw new BffError(409, 'invalid_request', '工作区名称已存在');
      if (this.listWorkspaces(context).length > MAX_WORKSPACES) {
        throw quotaExceeded(
          'workspaces',
          MAX_WORKSPACES,
          `每人在一个租户内最多有 ${MAX_WORKSPACES} 个工作区`,
        );
      }
      return workspace as unknown as Stage12Workspace;
    });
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

      const { count } = this.#db
        .prepare('SELECT COUNT(*) AS count FROM sessions WHERE workspaceId = ?')
        .get(workspaceId) as { count: number };
      if (count >= MAX_WORKSPACE_SESSIONS) {
        throw quotaExceeded(
          'sessions',
          MAX_WORKSPACE_SESSIONS,
          `一个工作区最多有 ${MAX_WORKSPACE_SESSIONS} 个会话，请换一个工作区`,
        );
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

  hasRunRequest(context: Stage12RequestContext, key: string): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM run_requests WHERE tenant_id = ? AND subject_id = ? AND key = ?')
        .get(context.tenantId, context.subjectId, key) !== undefined
    );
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
          ? existing.knowledgeKey === null &&
            existing.input === submission.input &&
            parseAgentSnapshot(existing.agentSnapshot)?.projectId === submission.projectId
          : existing.knowledgeKey === submission.knowledgeKey;
      if (existing.sessionId !== sessionId || !sameInput) {
        throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一条请求');
      }
      return existing;
    }
    if (this.pendingRun(sessionId)) {
      throw new BffError(
        409,
        'invalid_request',
        '上一次提交的结果还没有确认，正在自动恢复，请稍后重试',
        true,
        { reason: 'run_creation_pending' },
      );
    }
    return undefined;
  }

  /** 读出结果待确认的创建，连同原键和提交人，不依赖客户端就能重放。 */
  pendingRun(sessionId: string): PendingRun | undefined {
    const row = this.#db
      .prepare('SELECT * FROM run_requests WHERE sessionId = ? AND runId IS NULL')
      .get(sessionId) as unknown as
      (Reservation & { tenant_id: string; subject_id: string; key: string }) | undefined;
    if (!row) return undefined;
    const { tenant_id: tenantId, subject_id: subjectId, key, ...reservation } = row;
    return {
      key,
      context: { tenantId, subjectId, requestId: row.requestId, scopes: ['runs:write'] },
      reservation,
    };
  }

  pendingRunSessions(): string[] {
    return this.#db
      .prepare('SELECT sessionId FROM run_requests WHERE runId IS NULL ORDER BY rowid')
      .all()
      .map(({ sessionId }) => sessionId as string);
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
      if (this.listRuns(sessionId).length >= MAX_SESSION_RUNS) {
        throw quotaExceeded(
          'runs',
          MAX_SESSION_RUNS,
          `一个会话最多有 ${MAX_SESSION_RUNS} 次运行，请新建会话`,
        );
      }
      const upstreamSessionId = session.upstreamSessionId;
      const knowledgeKey = 'knowledgeKey' in submission ? submission.knowledgeKey : null;
      const agentSnapshot =
        'input' in submission && submission.projectId !== undefined
          ? JSON.stringify(this.projects.snapshot(session.workspaceId, submission.projectId))
          : null;
      this.#db
        .prepare(
          `INSERT INTO run_requests (tenant_id, subject_id, key, sessionId, input, requestId, upstreamSessionId, knowledgeKey, agentSnapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          agentSnapshot,
        );
      return {
        sessionId,
        input,
        requestId,
        upstreamSessionId,
        runId: null,
        knowledgeKey,
        agentSnapshot,
      };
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
          existingRun.knowledgeNote !== knowledgeNote ||
          existingRun.agentSnapshot !== reservation.agentSnapshot)
      ) {
        throw new Error('上游运行与本地记录不一致');
      }

      this.#db
        .prepare('UPDATE sessions SET upstreamSessionId = ? WHERE id = ?')
        .run(agent.upstreamSessionId, session.id);
      this.#db
        .prepare(
          `INSERT INTO runs (id, sessionId, input, status, createdAt, lastSeq, requestId, knowledgeNote, agentSnapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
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
          reservation.agentSnapshot,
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

export function parseAgentSnapshot(snapshot: string | null): Stage12AgentSnapshot | undefined {
  return snapshot === null ? undefined : (JSON.parse(snapshot) as Stage12AgentSnapshot);
}
