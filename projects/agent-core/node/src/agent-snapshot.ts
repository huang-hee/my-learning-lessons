import { STAGE12_AGENT_TOOLS } from '../../../../packages/contracts/src/agent-project.ts';
import type {
  Stage12AgentSnapshot,
  Stage12AgentTool,
} from '../../../../packages/contracts/src/agent-project.ts';
import { characterCount } from './text.ts';

const projectIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isConfiguredTool(value: unknown): value is Stage12AgentTool {
  return STAGE12_AGENT_TOOLS.some((name) => name === value);
}

function isTrimmedText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.isWellFormed() &&
    value === value.trim() &&
    value !== '' &&
    characterCount(value) <= max
  );
}

export function parseAgentSnapshot(value: unknown): Stage12AgentSnapshot | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
  const { projectId, projectName, version, instructions, tools } = value as Record<string, unknown>;
  if (
    Object.keys(value).length !== 5 ||
    typeof projectId !== 'string' ||
    !projectIdPattern.test(projectId) ||
    !isTrimmedText(projectName, 48) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !isTrimmedText(instructions, 2000) ||
    !Array.isArray(tools) ||
    tools.length > STAGE12_AGENT_TOOLS.length ||
    !tools.every(isConfiguredTool) ||
    new Set(tools).size !== tools.length
  ) {
    return;
  }
  return { projectId, projectName, version, instructions, tools };
}

export function allowsTool(snapshot: Stage12AgentSnapshot | null, name: string): boolean {
  return snapshot === null || snapshot.tools.some((allowed) => allowed === name);
}
