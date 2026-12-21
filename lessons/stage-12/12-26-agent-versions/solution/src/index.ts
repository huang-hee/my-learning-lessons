// region imports
import { randomUUID } from 'node:crypto';
import { cleanConfig, sameConfig } from './config.ts';
import type { AgentConfig, AgentProject, AgentSnapshot, Run } from './config.ts';
// endregion imports

export class AgentProjects {
  readonly #projects = new Map<string, AgentProject>();
  readonly #runs = new Map<string, Run>();

  createProject(workspaceId: string, name: string, draft: AgentConfig): AgentProject {
    const title = name.trim();
    if (title.length < 1 || title.length > 48 || !title.isWellFormed()) {
      throw new Error('项目名称须使用 1～48 个有效字符');
    }
    if (this.listProjects(workspaceId).some((project) => project.name === title)) {
      throw new Error('当前工作区已有同名项目');
    }
    const project: AgentProject = {
      id: randomUUID(),
      workspaceId,
      name: title,
      draft: cleanConfig(draft),
      activeVersion: null,
      versions: [],
      releases: [],
    };
    this.#projects.set(project.id, project);
    return structuredClone(project);
  }

  // region project-scope
  #owned(workspaceId: string, projectId: string): AgentProject | undefined {
    const project = this.#projects.get(projectId);
    return project?.workspaceId === workspaceId ? project : undefined;
  }

  listProjects(workspaceId: string): AgentProject[] {
    const projects = [...this.#projects.values()].filter(
      (project) => project.workspaceId === workspaceId,
    );
    return structuredClone(projects);
  }

  getProject(workspaceId: string, projectId: string): AgentProject | undefined {
    const project = this.#owned(workspaceId, projectId);
    return project && structuredClone(project);
  }
  // endregion project-scope

  // region save-draft
  saveDraft(workspaceId: string, projectId: string, draft: AgentConfig): AgentProject | undefined {
    const project = this.#owned(workspaceId, projectId);
    if (!project) return;
    project.draft = cleanConfig(draft);
    return structuredClone(project);
  }
  // endregion save-draft

  // region publish
  publish(workspaceId: string, projectId: string): AgentProject | undefined {
    const project = this.#owned(workspaceId, projectId);
    if (!project) return;
    const active = project.versions.find(({ version }) => version === project.activeVersion);
    if (active && sameConfig(active, project.draft)) return;

    const version = (project.versions.at(-1)?.version ?? 0) + 1;
    const createdAt = new Date().toISOString();
    project.versions.push({ ...structuredClone(project.draft), version, createdAt });
    project.activeVersion = version;
    project.releases.push({ action: 'publish', version, createdAt });
    return structuredClone(project);
  }
  // endregion publish

  // region rollback
  rollback(workspaceId: string, projectId: string, version: number): AgentProject | undefined {
    const project = this.#owned(workspaceId, projectId);
    if (!project || project.activeVersion === version) return;
    if (!project.versions.some((entry) => entry.version === version)) return;

    project.activeVersion = version;
    project.releases.push({ action: 'rollback', version, createdAt: new Date().toISOString() });
    return structuredClone(project);
  }
  // endregion rollback

  // region accept-run
  acceptRun(workspaceId: string, projectId: string, input: string): Run | undefined {
    const project = this.#owned(workspaceId, projectId);
    const active = project?.versions.find(({ version }) => version === project.activeVersion);
    if (!project || !active) return;

    const agentSnapshot: AgentSnapshot = {
      projectId: project.id,
      projectName: project.name,
      version: active.version,
      instructions: active.instructions,
      tools: [...active.tools],
    };
    const run = { id: randomUUID(), workspaceId, input, agentSnapshot };
    this.#runs.set(run.id, run);
    return structuredClone(run);
  }
  // endregion accept-run

  // region replay-run
  getRun(workspaceId: string, runId: string): Run | undefined {
    const run = this.#runs.get(runId);
    return run?.workspaceId === workspaceId ? structuredClone(run) : undefined;
  }

  executeRun<T>(
    workspaceId: string,
    runId: string,
    execute: (input: string, snapshot: AgentSnapshot) => T,
  ): T | undefined {
    const run = this.getRun(workspaceId, runId);
    if (run) return execute(run.input, run.agentSnapshot);
  }
  // endregion replay-run
}
