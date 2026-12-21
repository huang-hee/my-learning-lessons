export const STAGE12_AGENT_TOOLS = ['calculator', 'save_note', 'slow_task'] as const;

export type Stage12AgentTool = (typeof STAGE12_AGENT_TOOLS)[number];

export interface Stage12AgentConfig {
  instructions: string;
  tools: Stage12AgentTool[];
}

export interface Stage12AgentVersion extends Stage12AgentConfig {
  version: number;
  createdAt: string;
}

export interface Stage12AgentRelease {
  action: 'publish' | 'rollback';
  version: number;
  createdAt: string;
}

export interface Stage12AgentProject {
  id: string;
  workspaceId: string;
  name: string;
  draft: Stage12AgentConfig;
  revision: number;
  activeVersion: number | null;
  versions: Stage12AgentVersion[];
  releases: Stage12AgentRelease[];
  createdAt: string;
  updatedAt: string;
}

export interface Stage12AgentSnapshot extends Stage12AgentConfig {
  projectId: string;
  projectName: string;
  version: number;
}

export interface Stage12AgentProjectListResponse {
  projects: Stage12AgentProject[];
  canWrite: boolean;
}

export interface Stage12AgentProjectResponse {
  project: Stage12AgentProject;
}

export interface Stage12AgentProjectCreateRequest extends Stage12AgentConfig {
  workspaceId: string;
  name: string;
}

export interface Stage12AgentProjectDraftRequest extends Stage12AgentConfig {
  revision: number;
}

export interface Stage12AgentProjectPublishRequest {
  revision: number;
}

export interface Stage12AgentProjectRollbackRequest extends Stage12AgentProjectPublishRequest {
  version: number;
}
