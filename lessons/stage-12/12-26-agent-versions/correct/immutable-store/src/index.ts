import { randomUUID } from 'node:crypto';
import { cleanConfig, sameConfig } from './config.ts';
import type { AgentConfig, AgentProject, AgentRelease, Run } from './config.ts';

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

export class AgentProjects {
  #projects: readonly AgentProject[] = [];
  #runs: readonly Run[] = [];

  createProject(workspaceId: string, name: string, draft: AgentConfig): AgentProject {
    const title = name.trim();
    if (title.length < 1 || title.length > 48 || !title.isWellFormed()) {
      throw new Error('项目名称须使用 1～48 个有效字符');
    }
    if (this.listProjects(workspaceId).some((project) => project.name === title)) {
      throw new Error('当前工作区已有同名项目');
    }
    const project: AgentProject = frozen({
      id: randomUUID(),
      workspaceId,
      name: title,
      draft: cleanConfig(draft),
      activeVersion: null,
      versions: [],
      releases: [],
    });
    this.#projects = [...this.#projects, project];
    return project;
  }

  listProjects(workspaceId: string): AgentProject[] {
    return this.#projects.filter((project) => project.workspaceId === workspaceId);
  }

  getProject(workspaceId: string, projectId: string): AgentProject | undefined {
    return this.listProjects(workspaceId).find((project) => project.id === projectId);
  }

  #replace(project: AgentProject, change: Partial<AgentProject>): AgentProject {
    const next = frozen({ ...project, ...change });
    this.#projects = this.#projects.map((item) => (item === project ? next : item));
    return next;
  }

  saveDraft(workspaceId: string, projectId: string, draft: AgentConfig): AgentProject | undefined {
    const project = this.getProject(workspaceId, projectId);
    return project && this.#replace(project, { draft: cleanConfig(draft) });
  }

  publish(workspaceId: string, projectId: string): AgentProject | undefined {
    const project = this.getProject(workspaceId, projectId);
    if (!project) return;
    const { versions, releases, draft, activeVersion } = project;
    const active = versions.find((entry) => entry.version === activeVersion);
    if (active && sameConfig(active, draft)) return;
    const version = Math.max(0, ...versions.map((entry) => entry.version)) + 1;
    const createdAt = new Date().toISOString();
    const release: AgentRelease = { action: 'publish', version, createdAt };
    return this.#replace(project, {
      versions: [...versions, { ...draft, version, createdAt }],
      activeVersion: version,
      releases: [...releases, release],
    });
  }

  rollback(workspaceId: string, projectId: string, version: number): AgentProject | undefined {
    const project = this.getProject(workspaceId, projectId);
    if (!project || project.activeVersion === version) return;
    if (project.versions.every((entry) => entry.version !== version)) return;
    const release: AgentRelease = {
      action: 'rollback',
      version,
      createdAt: new Date().toISOString(),
    };
    return this.#replace(project, {
      activeVersion: version,
      releases: [...project.releases, release],
    });
  }

  acceptRun(workspaceId: string, projectId: string, input: string): Run | undefined {
    const project = this.getProject(workspaceId, projectId);
    const active = project?.versions.find(({ version }) => version === project.activeVersion);
    if (!project || !active) return;
    const { version, instructions, tools } = active;
    const agentSnapshot = {
      projectId,
      projectName: project.name,
      version,
      instructions,
      tools,
    };
    const run: Run = frozen({ id: randomUUID(), workspaceId, input, agentSnapshot });
    this.#runs = [...this.#runs, run];
    return run;
  }

  getRun(workspaceId: string, runId: string): Run | undefined {
    return this.#runs.find((run) => run.id === runId && run.workspaceId === workspaceId);
  }

  executeRun<T>(
    workspaceId: string,
    runId: string,
    execute: (input: string, snapshot: Run['agentSnapshot']) => T,
  ): T | undefined {
    const run = this.getRun(workspaceId, runId);
    return run && execute(run.input, run.agentSnapshot);
  }
}
