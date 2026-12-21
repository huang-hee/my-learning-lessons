export const TOOLS = ['calculator', 'save_note', 'slow_task'] as const;
export type AgentTool = (typeof TOOLS)[number];

export interface AgentConfig {
  instructions: string;
  tools: AgentTool[];
}

export interface AgentVersion extends AgentConfig {
  version: number;
  createdAt: string;
}

export interface AgentRelease {
  action: 'publish' | 'rollback';
  version: number;
  createdAt: string;
}

export interface AgentProject {
  id: string;
  workspaceId: string;
  name: string;
  draft: AgentConfig;
  activeVersion: number | null;
  versions: AgentVersion[];
  releases: AgentRelease[];
}

export interface AgentSnapshot extends AgentConfig {
  projectId: string;
  projectName: string;
  version: number;
}

export interface Run {
  id: string;
  workspaceId: string;
  input: string;
  agentSnapshot: AgentSnapshot;
}

export function cleanConfig(config: AgentConfig): AgentConfig {
  const instructions = config.instructions.trim();
  if (instructions.length < 1 || instructions.length > 2000 || !instructions.isWellFormed()) {
    throw new Error('运行指令须使用 1～2000 个有效字符');
  }
  const { tools } = config;
  if (tools.some((tool) => !TOOLS.includes(tool)) || new Set(tools).size !== tools.length) {
    throw new Error('工具须来自目录且不得重复');
  }
  return { instructions, tools: [...tools] };
}

export function sameConfig(first: AgentConfig, second: AgentConfig): boolean {
  return (
    first.instructions === second.instructions &&
    first.tools.length === second.tools.length &&
    first.tools.every((tool) => second.tools.includes(tool))
  );
}
