import type { ReplayApi, Run } from './model.ts';

export function replaySnapshot(run: Run, api: ReplayApi) {
  const projectId = run.agentSnapshot?.projectId;
  return projectId ? api.currentVersion(projectId) : undefined;
}
