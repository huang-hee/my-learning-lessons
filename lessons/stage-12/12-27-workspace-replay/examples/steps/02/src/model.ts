export interface Scope {
  tenantId: string;
  tenantName: string;
  workspaceId: string;
  workspaceName: string;
}

export interface AgentSnapshot {
  projectId: string;
  projectName: string;
  version: number;
  instructions: string;
  tools: readonly string[];
}

export interface Run {
  id: string;
  title: string;
  events: readonly string[];
  agentSnapshot?: AgentSnapshot;
}

export interface ReplayApi {
  listRuns(scope: Scope, signal: AbortSignal): Promise<readonly Run[]>;
  subscribe(scope: Scope, runId: string, onEvent: (event: string) => void): () => void;
  currentVersion(projectId: string): AgentSnapshot | undefined;
}
