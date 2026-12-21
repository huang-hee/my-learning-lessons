import type { Stage12RequestContext } from '@mll/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { invalid, notFound, sendJson } from './errors.ts';
import { readSingleHeader, requireScope } from './identity.ts';
import { hasFields, idValue, queryId, readBody } from './request.ts';
import { isTaskScenario, summarizeTask, taskText } from './task-protocol.ts';
import type { Tasks } from './tasks.ts';

const taskPath = /^\/v1\/tasks\/([A-Za-z0-9_-]+)(?:\/(events|decision|cancel|retry))?$/;

function readKey(request: IncomingMessage, context: Stage12RequestContext): string {
  const key = readSingleHeader(request, 'idempotency-key');
  if (
    key === undefined ||
    !/^[\x20-\x7e]{1,255}$/.test(key) ||
    key.trim() === '' ||
    (context.idempotencyKey !== undefined && context.idempotencyKey !== key)
  ) {
    throw invalid('Idempotency-Key');
  }
  return key;
}

export async function routeTasks({
  tasks,
  url,
  request,
  response,
  context,
  ownsWorkspace,
}: {
  tasks: Tasks;
  url: URL;
  request: IncomingMessage;
  response: ServerResponse;
  context: Stage12RequestContext;
  ownsWorkspace: (workspaceId: string) => boolean;
}): Promise<void> {
  const { method } = request;
  requireScope(context, 'runs:read');
  if (url.pathname === '/v1/tasks') {
    if (method === 'GET') {
      const workspaceId = queryId(url, 'workspaceId');
      if (!ownsWorkspace(workspaceId)) throw notFound();
      sendJson(response, 200, {
        tasks: tasks.list(workspaceId).map(summarizeTask),
        canWrite: context.scopes.includes('runs:write'),
        canApprove: context.scopes.includes('approvals:write'),
      });
      return;
    }
    if (method !== 'POST') throw notFound();
    requireScope(context, 'runs:write');
    const key = readKey(request, context);
    const body = await readBody(request);
    if (!hasFields(body, 'workspaceId', 'title', 'description', 'scenario')) throw invalid('body');
    const workspaceId = idValue(body.workspaceId, 'workspaceId');
    if (!ownsWorkspace(workspaceId)) throw notFound();
    const title = taskText(body.title, 'title', 80);
    const description = taskText(body.description, 'description', 500);
    const { scenario } = body;
    if (!isTaskScenario(scenario)) throw invalid('scenario');
    const result = await tasks.create({ workspaceId, title, description, scenario }, context, key);
    sendJson(response, result.status, { task: result.task });
    return;
  }

  const matched = taskPath.exec(url.pathname);
  if (!matched) throw notFound();
  const runId = idValue(matched[1], 'runId');
  const subpath = matched[2];
  if (method === 'GET' && (subpath === undefined || subpath === 'events')) {
    const record = tasks.get(context, runId);
    if (subpath === 'events') {
      const values = url.searchParams.getAll('after');
      const after = Number(values[0] ?? '0');
      if (values.length > 1 || !/^\d+$/.test(values[0] ?? '0') || !Number.isSafeInteger(after)) {
        throw invalid('after');
      }
      sendJson(response, 200, {
        events: [...record.prefix, ...record.events].slice(after),
      });
    } else {
      sendJson(response, 200, { task: record.task });
    }
    return;
  }
  if (method !== 'POST') throw notFound();
  if (subpath === 'decision') {
    requireScope(context, 'approvals:write');
    const body = await readBody(request);
    if (!hasFields(body, 'decision')) throw invalid('body');
    if (body.decision !== 'approve' && body.decision !== 'reject') throw invalid('decision');
    sendJson(response, 200, { task: await tasks.decision(context, runId, body.decision) });
    return;
  }
  if (subpath === 'cancel') {
    requireScope(context, 'runs:write');
    if (!hasFields(await readBody(request, true))) throw invalid('body');
    sendJson(response, 200, { task: await tasks.cancel(context, runId) });
    return;
  }
  if (subpath === 'retry') {
    requireScope(context, 'runs:write');
    const key = readKey(request, context);
    const body = await readBody(request);
    if (!hasFields(body, 'executionId')) throw invalid('body');
    const executionId = idValue(body.executionId, 'executionId');
    sendJson(response, 200, { task: await tasks.retry(context, runId, executionId, key) });
    return;
  }
  throw notFound();
}
