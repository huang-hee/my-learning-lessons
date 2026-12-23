import {
  STAGE12_AGENT_TOOLS,
  type Stage12AgentConfig,
  type Stage12AgentTool,
  type Stage12RequestContext,
} from '@mll/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ProjectStore } from './agent-project-store.ts';
import { invalid, notFound, sendJson } from './errors.ts';
import { requireScope } from './identity.ts';
import { hasFields, idValue, queryId, readBody, stringValue } from './request.ts';

const PROJECTS = '/v1/agent-projects';
const PROJECT_ACTION = /^\/v1\/agent-projects\/([A-Za-z0-9_-]+)\/(draft|publish|rollback)$/;

function trimmedText(value: unknown, field: string, max: number): string {
  const text = stringValue(typeof value === 'string' ? value.trim() : value, field, max);
  if (!text.isWellFormed()) throw invalid(field);
  return text;
}

function count(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw invalid(field);
  return value;
}

function isTool(value: unknown): value is Stage12AgentTool {
  return STAGE12_AGENT_TOOLS.some((tool) => tool === value);
}

function config(body: Record<string, unknown>): Stage12AgentConfig {
  const instructions = trimmedText(body.instructions, 'instructions', 2000);
  const { tools } = body;
  if (!Array.isArray(tools) || !tools.every(isTool) || new Set(tools).size !== tools.length) {
    throw invalid('tools');
  }
  return { instructions, tools };
}

export async function routeProjects({
  request,
  response,
  url,
  context,
  store,
}: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  context: Stage12RequestContext;
  store: {
    projects: ProjectStore;
    ownsWorkspace(context: Stage12RequestContext, workspaceId: string): boolean;
  };
}): Promise<void> {
  const projects = store.projects;
  const collection = url.pathname === PROJECTS;
  if (collection && request.method === 'GET') {
    requireScope(context, 'runs:read');
    const single = url.searchParams.has('projectId');
    if (url.searchParams.size !== (single ? 2 : 1)) throw invalid('query');
    const workspaceId = queryId(url, 'workspaceId');
    if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
    if (single) {
      sendJson(response, 200, { project: projects.read(workspaceId, queryId(url, 'projectId')) });
      return;
    }
    sendJson(response, 200, {
      projects: projects.list(workspaceId),
      canWrite: context.scopes.includes('runs:write'),
    });
    return;
  }

  const action = PROJECT_ACTION.exec(url.pathname);
  if (request.method !== 'POST' || (!collection && !action)) throw notFound();
  requireScope(context, 'runs:write');
  if (url.searchParams.size !== 0) throw invalid('query');

  if (collection) {
    const body = await readBody(request);
    if (!hasFields(body, 'workspaceId', 'name', 'instructions', 'tools')) throw invalid('body');
    const workspaceId = idValue(body.workspaceId, 'workspaceId');
    if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
    const name = trimmedText(body.name, 'name', 48);
    sendJson(response, 201, { project: projects.create(workspaceId, name, config(body)) });
    return;
  }

  const projectId = idValue(action?.[1], 'projectId');
  const workspaceId = projects.workspaceId(projectId);
  if (workspaceId === undefined || !store.ownsWorkspace(context, workspaceId)) throw notFound();
  const body = await readBody(request);
  const revision = count(body.revision, 'revision');
  switch (action?.[2]) {
    case 'draft':
      if (!hasFields(body, 'revision', 'instructions', 'tools')) throw invalid('body');
      sendJson(response, 200, {
        project: projects.saveDraft(workspaceId, projectId, revision, config(body)),
      });
      break;
    case 'publish':
      if (!hasFields(body, 'revision')) throw invalid('body');
      sendJson(response, 200, { project: projects.publish(workspaceId, projectId, revision) });
      break;
    case 'rollback':
      if (!hasFields(body, 'revision', 'version')) throw invalid('body');
      sendJson(response, 200, {
        project: projects.rollback(
          workspaceId,
          projectId,
          revision,
          count(body.version, 'version'),
        ),
      });
      break;
  }
}
