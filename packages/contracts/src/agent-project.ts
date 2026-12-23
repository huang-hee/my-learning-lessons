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

interface Stage12AgentProjectFields {
  id: string;
  workspaceId: string;
  name: string;
  draft: Stage12AgentConfig;
  revision: number;
  activeVersion: number | null;
  createdAt: string;
  updatedAt: string;
}

/** 列表里的项目只带生效版本，历史版本和发布记录从单个项目读取。 */
export interface Stage12AgentProjectSummary extends Stage12AgentProjectFields {
  active: Stage12AgentVersion | null;
}

export interface Stage12AgentProject extends Stage12AgentProjectFields {
  versions: Stage12AgentVersion[];
  releases: Stage12AgentRelease[];
}

export interface Stage12AgentSnapshot extends Stage12AgentConfig {
  projectId: string;
  projectName: string;
  version: number;
}

export interface Stage12AgentProjectListResponse {
  projects: Stage12AgentProjectSummary[];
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
