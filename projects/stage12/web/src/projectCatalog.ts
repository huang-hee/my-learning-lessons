import { useEffect, useRef, useState } from 'react';
import {
  STAGE12_AGENT_TOOLS,
  type Stage12AgentConfig,
  type Stage12AgentProject,
  type Stage12AgentProjectSummary,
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
  | { status: 'loaded'; projects: Stage12AgentProjectSummary[]; canWrite: boolean };

function summarize(project: Stage12AgentProject): Stage12AgentProjectSummary {
  const { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt } = project;
  const active = project.versions.find(({ version }) => version === activeVersion) ?? null;
  return { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt, active };
}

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
        const summary = summarize(project);
        const projects = existing.some((item) => item.id === project.id)
          ? existing.map((item) => (item.id === project.id ? summary : item))
          : [...existing, summary];
        return { ...current, catalog: { ...current.catalog, projects } };
      });
    },
  };
}

/** 读取选中项目的全部版本和发布记录。未发布过的项目没有记录，不用读取。 */
export function useProjectDetail(
  api: Pick<G7Api, 'getProject'>,
  summary: Stage12AgentProjectSummary | undefined,
  onLoad: (project: Stage12AgentProject) => void,
) {
  const [detail, setDetail] = useState<Stage12AgentProject>();
  const [failedKey, setFailedKey] = useState('');
  const [attempt, setAttempt] = useState(0);
  const wanted = summary?.activeVersion == null ? undefined : summary;
  const { id = '', revision, workspaceId = '' } = wanted ?? {};
  const key = JSON.stringify([workspaceId, id, revision]);
  const current = detail?.id === id && detail.revision === revision ? detail : undefined;
  const loaded = useRef(onLoad);
  useEffect(() => {
    loaded.current = onLoad;
  });

  useEffect(() => {
    if (!id || current) return;
    const controller = new AbortController();
    api.getProject(workspaceId, id, controller.signal).then(
      (project) => {
        if (controller.signal.aborted) return;
        setFailedKey('');
        setDetail(project);
        loaded.current(project);
      },
      () => {
        if (!controller.signal.aborted) setFailedKey(key);
      },
    );
    return () => controller.abort();
  }, [api, attempt, current, id, key, workspaceId]);

  return {
    detail: current,
    failed: failedKey === key,
    setDetail,
    reload: () => {
      setFailedKey('');
      setAttempt((value) => value + 1);
    },
  };
}

export { STAGE12_AGENT_TOOLS as agentToolIds };
