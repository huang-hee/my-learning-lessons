import type {
  Stage12AgentConfig,
  Stage12AgentProject,
  Stage12AgentProjectSummary,
  Stage12AgentRelease,
  Stage12AgentSnapshot,
  Stage12AgentVersion,
} from '@mll/contracts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { BffError, notFound, quotaExceeded } from './errors.ts';

export const MAX_WORKSPACE_PROJECTS = 50;
export const MAX_PROJECT_VERSIONS = 100;
const MAX_LISTED_RELEASES = 100;

const schema = `
  CREATE TABLE IF NOT EXISTS agent_projects (
    id TEXT PRIMARY KEY,
    workspaceId TEXT NOT NULL REFERENCES workspaces(id),
    name TEXT NOT NULL,
    draft TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    activeVersion INTEGER,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    UNIQUE (workspaceId, name),
    FOREIGN KEY (id, activeVersion) REFERENCES agent_project_versions(projectId, version)
  );
  CREATE TABLE IF NOT EXISTS agent_project_versions (
    projectId TEXT NOT NULL REFERENCES agent_projects(id),
    version INTEGER NOT NULL CHECK (version >= 1),
    config TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    PRIMARY KEY (projectId, version)
  );
  CREATE TABLE IF NOT EXISTS agent_project_releases (
    id INTEGER PRIMARY KEY,
    projectId TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('publish', 'rollback')),
    version INTEGER NOT NULL,
    createdAt TEXT NOT NULL,
    FOREIGN KEY (projectId, version) REFERENCES agent_project_versions(projectId, version)
  );
  CREATE INDEX IF NOT EXISTS agent_project_releases_by_project ON agent_project_releases(projectId);
`;

type ProjectRow = Omit<Stage12AgentProject, 'draft' | 'versions' | 'releases'> & { draft: string };
type VersionRow = { version: number; config: string; createdAt: string };
type ProjectChange = Partial<Pick<ProjectRow, 'draft' | 'activeVersion'>>;

function conflict(reason: string, message: string, details = {}): BffError {
  return new BffError(409, 'invalid_request', message, false, { ...details, reason });
}

function config(value: string): Stage12AgentConfig {
  return JSON.parse(value) as Stage12AgentConfig;
}

function versionOf({ version, config: json, createdAt }: VersionRow): Stage12AgentVersion {
  return { version, createdAt, ...config(json) };
}

function sameConfig(a: Stage12AgentConfig, b: Stage12AgentConfig): boolean {
  return (
    a.instructions === b.instructions &&
    a.tools.length === b.tools.length &&
    a.tools.every((tool) => b.tools.includes(tool))
  );
}

export class ProjectStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(schema);
  }

  /** 列表只带生效版本。历史版本会一直累积，合在一起会超出网关允许的响应大小。 */
  list(workspaceId: string): Stage12AgentProjectSummary[] {
    return this.#transaction(false, () => {
      const rows = this.#db
        .prepare('SELECT * FROM agent_projects WHERE workspaceId = ? ORDER BY rowid')
        .all(workspaceId) as unknown as ProjectRow[];
      return rows.map((row) => {
        const active =
          row.activeVersion === null ? undefined : this.#version(row.id, row.activeVersion);
        return { ...row, draft: config(row.draft), active: active ? versionOf(active) : null };
      });
    });
  }

  read(workspaceId: string, projectId: string): Stage12AgentProject {
    return this.#transaction(false, () => this.#project(this.#owned(workspaceId, projectId)));
  }

  workspaceId(projectId: string): string | undefined {
    const row = this.#db
      .prepare('SELECT workspaceId FROM agent_projects WHERE id = ?')
      .get(projectId) as { workspaceId: string } | undefined;
    return row?.workspaceId;
  }

  create(workspaceId: string, name: string, draft: Stage12AgentConfig): Stage12AgentProject {
    return this.#transaction(true, () => {
      const createdAt = new Date().toISOString();
      const id = randomUUID();
      const result = this.#db
        .prepare(
          `INSERT INTO agent_projects (id, workspaceId, name, draft, revision, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT (workspaceId, name) DO NOTHING`,
        )
        .run(id, workspaceId, name, JSON.stringify(draft), createdAt, createdAt);
      if (result.changes === 0) throw conflict('project_name_conflict', '当前工作区已有同名项目');
      const { count } = this.#db
        .prepare('SELECT COUNT(*) AS count FROM agent_projects WHERE workspaceId = ?')
        .get(workspaceId) as { count: number };
      if (count > MAX_WORKSPACE_PROJECTS) {
        throw quotaExceeded(
          'projects',
          MAX_WORKSPACE_PROJECTS,
          `一个工作区最多有 ${MAX_WORKSPACE_PROJECTS} 个 Agent 项目`,
        );
      }
      return this.#project(this.#owned(workspaceId, id));
    });
  }

  saveDraft(
    workspaceId: string,
    projectId: string,
    revision: number,
    draft: Stage12AgentConfig,
  ): Stage12AgentProject {
    return this.#change(workspaceId, projectId, revision, () => ({ draft: JSON.stringify(draft) }));
  }

  publish(workspaceId: string, projectId: string, revision: number): Stage12AgentProject {
    return this.#change(workspaceId, projectId, revision, (row, at) => {
      if (row.activeVersion !== null) {
        const active = this.#version(projectId, row.activeVersion);
        if (!active) throw new Error('项目生效版本记录缺失');
        if (sameConfig(config(row.draft), config(active.config))) {
          throw conflict('already_active', '草稿与生效版本相同');
        }
      }
      const { latest } = this.#db
        .prepare('SELECT MAX(version) AS latest FROM agent_project_versions WHERE projectId = ?')
        .get(projectId) as { latest: number | null };
      if (latest !== null && latest >= MAX_PROJECT_VERSIONS) {
        throw quotaExceeded(
          'project_versions',
          MAX_PROJECT_VERSIONS,
          `一个项目最多发布 ${MAX_PROJECT_VERSIONS} 个版本，请新建项目`,
        );
      }
      const version = (latest ?? 0) + 1;
      this.#db
        .prepare(
          `INSERT INTO agent_project_versions (projectId, version, config, createdAt)
           VALUES (?, ?, ?, ?)`,
        )
        .run(projectId, version, row.draft, at);
      this.#release(projectId, 'publish', version, at);
      return { activeVersion: version };
    });
  }

  rollback(
    workspaceId: string,
    projectId: string,
    revision: number,
    version: number,
  ): Stage12AgentProject {
    return this.#change(workspaceId, projectId, revision, (row, at) => {
      if (row.activeVersion === version) throw conflict('already_active', '该版本已生效');
      if (!this.#version(projectId, version)) throw notFound();
      this.#release(projectId, 'rollback', version, at);
      return { activeVersion: version };
    });
  }

  snapshot(workspaceId: string, projectId: string): Stage12AgentSnapshot {
    const row = this.#db
      .prepare(
        `SELECT p.name, v.version, v.config FROM agent_projects AS p
         LEFT JOIN agent_project_versions AS v ON p.id = v.projectId AND p.activeVersion = v.version
         WHERE p.id = ? AND p.workspaceId = ?`,
      )
      .get(projectId, workspaceId) as
      | { name: string; version: number; config: string }
      | { name: string; version: null; config: null }
      | undefined;
    if (!row) throw notFound();
    if (row.version === null) throw conflict('project_not_published', '该 Agent 项目尚未发布');
    return { projectId, projectName: row.name, version: row.version, ...config(row.config) };
  }

  #owned(workspaceId: string, projectId: string): ProjectRow {
    const row = this.#db
      .prepare('SELECT * FROM agent_projects WHERE id = ? AND workspaceId = ?')
      .get(projectId, workspaceId) as ProjectRow | undefined;
    if (!row) throw notFound();
    return row;
  }

  #project(row: ProjectRow): Stage12AgentProject {
    const versions = this.#db
      .prepare(
        `SELECT version, config, createdAt FROM agent_project_versions
         WHERE projectId = ? AND (version = ? OR version > (
           SELECT MAX(version) FROM agent_project_versions WHERE projectId = ?
         ) - ?) ORDER BY version`,
      )
      .all(row.id, row.activeVersion, row.id, MAX_PROJECT_VERSIONS) as unknown as VersionRow[];
    const releases = this.#db
      .prepare(
        `SELECT action, version, createdAt FROM agent_project_releases
         WHERE projectId = ? ORDER BY id DESC LIMIT ?`,
      )
      .all(row.id, MAX_LISTED_RELEASES) as unknown as Stage12AgentRelease[];
    return {
      ...row,
      draft: config(row.draft),
      versions: versions.map(versionOf),
      releases: releases.reverse(),
    };
  }

  #version(projectId: string, version: number): VersionRow | undefined {
    return this.#db
      .prepare(
        'SELECT version, config, createdAt FROM agent_project_versions WHERE projectId = ? AND version = ?',
      )
      .get(projectId, version) as VersionRow | undefined;
  }

  #release(projectId: string, action: Stage12AgentRelease['action'], version: number, at: string) {
    this.#db
      .prepare(
        'INSERT INTO agent_project_releases (projectId, action, version, createdAt) VALUES (?, ?, ?, ?)',
      )
      .run(projectId, action, version, at);
  }

  #change(
    workspaceId: string,
    projectId: string,
    revision: number,
    change: (row: ProjectRow, at: string) => ProjectChange,
  ): Stage12AgentProject {
    return this.#transaction(true, () => {
      const row = this.#owned(workspaceId, projectId);
      const stale = () =>
        conflict('revision_conflict', '项目已被更新，请刷新后重试', { revision: row.revision });
      if (row.revision !== revision) throw stale();
      const updatedAt = new Date().toISOString();
      const { draft = row.draft, activeVersion = row.activeVersion } = change(row, updatedAt);
      const result = this.#db
        .prepare(
          `UPDATE agent_projects SET draft = ?, activeVersion = ?, updatedAt = ?, revision = revision + 1
           WHERE id = ? AND workspaceId = ? AND revision = ?`,
        )
        .run(draft, activeVersion, updatedAt, projectId, workspaceId, revision);
      if (result.changes !== 1) throw stale();
      return this.#project({ ...row, draft, activeVersion, updatedAt, revision: revision + 1 });
    });
  }

  #transaction<T>(write: boolean, operation: () => T): T {
    this.#db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = operation();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
