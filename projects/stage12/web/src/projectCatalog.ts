import { useEffect, useState } from 'react';
import {
  STAGE12_AGENT_TOOLS,
  type Stage12AgentConfig,
  type Stage12AgentProject,
  type Stage12AgentTool,
} from '@mll/contracts';
import type { G7Api } from './api';

export const agentTools: Record<Stage12AgentTool, string> = {
  calculator: '计算器',
  save_note: '保存笔记',
  slow_task: '慢任务',
};

export function listAgentTools(tools: Stage12AgentTool[]) {
  return tools.map((tool) => agentTools[tool]).join('、') || '无';
}

export function sameAgentConfig(first: Stage12AgentConfig, second: Stage12AgentConfig) {
  return (
    first.instructions === second.instructions &&
    first.tools.length === second.tools.length &&
    first.tools.every((tool) => second.tools.includes(tool))
  );
}

type Catalog =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'loaded'; projects: Stage12AgentProject[]; canWrite: boolean };

export function useProjectCatalog(api: Pick<G7Api, 'listProjects'>, workspaceId: string) {
  const [response, setResponse] = useState<{
    api: Pick<G7Api, 'listProjects'>;
    workspaceId: string;
    catalog: Catalog;
  }>();
  const [attempt, setAttempt] = useState(0);
  const catalog: Catalog =
    response?.api === api && response.workspaceId === workspaceId
      ? response.catalog
      : { status: 'loading' };

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await api.listProjects(workspaceId, controller.signal);
        if (!controller.signal.aborted) {
          setResponse({ api, workspaceId, catalog: { status: 'loaded', ...result } });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResponse({ api, workspaceId, catalog: { status: 'failed' } });
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [api, attempt, workspaceId]);

  return {
    catalog,
    reload: () => {
      setResponse(undefined);
      setAttempt((current) => current + 1);
    },
    replace: (project: Stage12AgentProject) => {
      setResponse((current) => {
        if (
          current?.api !== api ||
          current.workspaceId !== workspaceId ||
          current.catalog.status !== 'loaded'
        ) {
          return current;
        }
        const { projects: existing } = current.catalog;
        const projects = existing.some((item) => item.id === project.id)
          ? existing.map((item) => (item.id === project.id ? project : item))
          : [...existing, project];
        return { ...current, catalog: { ...current.catalog, projects } };
      });
    },
  };
}

export { STAGE12_AGENT_TOOLS as agentToolIds };
