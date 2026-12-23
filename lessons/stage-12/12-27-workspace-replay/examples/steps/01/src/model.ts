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

export interface RunEvent {
  /** 在这次运行里从 1 开始编号，历史和实时送来的同一条事件序号相同。 */
  seq: number;
  text: string;
}

export interface Run {
  id: string;
  title: string;
  events: readonly RunEvent[];
  agentSnapshot?: AgentSnapshot;
}

export interface ReplayApi {
  listRuns(scope: Scope, signal: AbortSignal): Promise<readonly Run[]>;
  subscribe(scope: Scope, runId: string, onEvent: (event: RunEvent) => void): () => void;
  currentVersion(projectId: string): AgentSnapshot | undefined;
}
