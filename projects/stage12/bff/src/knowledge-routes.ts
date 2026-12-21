import type { Stage12KnowledgePlanSelection, Stage12RequestContext } from '@mll/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { invalid, notFound, sendJson } from './errors.ts';
import { requireScope } from './identity.ts';
import { isCount, isKnowledgeText, MAX_DOCUMENT_BYTES } from './knowledge-plan.ts';
import { knowledgeUnavailable, type KnowledgeApi } from './knowledge.ts';
import { hasFields, idValue, queryId, readBody } from './request.ts';

const DOCUMENT_PATH = /^\/v1\/knowledge\/documents\/([A-Za-z0-9_-]+)(\/rollback)?$/;

export function knowledgeSelection(value: unknown): Stage12KnowledgePlanSelection {
  if (!hasFields(value, 'answerId', 'title')) throw invalid('knowledge');
  return {
    answerId: idValue(value.answerId, 'answerId'),
    title: knowledgeText(value.title, 'title', 80),
  };
}

function knowledgeText(value: unknown, field: string, limit: number): string {
  // 保持与 Python str.strip 的 Unicode 空白边界一致。
  const text =
    typeof value === 'string'
      ? // eslint-disable-next-line no-control-regex
        value.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, '')
      : value;
  if (!isKnowledgeText(text, limit)) throw invalid(field);
  return text;
}

function assertQuery(url: URL, ...keys: string[]): void {
  if (url.searchParams.size !== keys.length || keys.some((key) => !url.searchParams.has(key))) {
    throw invalid('query');
  }
}

function versionValue(value: unknown): number {
  if (!isCount(value)) throw invalid('version');
  return value;
}

export async function routeKnowledge({
  url,
  request,
  response,
  context,
  edgeContext,
  knowledge,
  ownsWorkspace,
}: {
  url: URL;
  request: IncomingMessage;
  response: ServerResponse;
  context: Stage12RequestContext;
  edgeContext: string;
  knowledge?: KnowledgeApi;
  ownsWorkspace: (workspaceId: string) => boolean;
}): Promise<void> {
  const documents = url.pathname === '/v1/knowledge/documents';
  const search = url.pathname === '/v1/knowledge/search';
  const plans = url.pathname === '/v1/knowledge/plans';
  const [, source, rollback] = DOCUMENT_PATH.exec(url.pathname) ?? [];
  const version = source !== undefined && rollback === undefined;
  const reading = request.method === 'GET' && (documents || version);
  const writing = request.method === 'POST' && (documents || rollback !== undefined);
  const answering = request.method === 'POST' && (search || plans);
  if (!reading && !writing && !answering) throw notFound();

  requireScope(context, writing ? 'runs:write' : 'runs:read');
  const sourceId = source === undefined ? undefined : idValue(source, 'sourceId');
  assertQuery(url, ...(reading ? (version ? ['workspaceId', 'version'] : ['workspaceId']) : []));

  const body = reading ? {} : await readBody(request);
  const workspaceId = reading
    ? queryId(url, 'workspaceId')
    : idValue(body.workspaceId, 'workspaceId');
  if (!ownsWorkspace(workspaceId)) throw notFound();
  if (!knowledge) throw knowledgeUnavailable();
  const workspace = { edgeContext, workspaceId };

  if (reading) {
    if (sourceId === undefined) {
      sendJson(response, 200, {
        documents: await knowledge.list(workspace),
        canWrite: context.scopes.includes('runs:write'),
      });
    } else {
      const requested = url.searchParams.get('version') ?? '';
      if (!/^[1-9][0-9]*$/.test(requested)) throw invalid('version');
      sendJson(
        response,
        200,
        await knowledge.readVersion(workspace, sourceId, versionValue(Number(requested))),
      );
    }
    return;
  }

  if (documents) {
    if (!hasFields(body, 'workspaceId', 'title', 'text')) throw invalid('body');
    const title = knowledgeText(body.title, 'title', 80);
    const { text } = body;
    if (
      !isKnowledgeText(text, MAX_DOCUMENT_BYTES) ||
      Buffer.byteLength(text) > MAX_DOCUMENT_BYTES
    ) {
      throw invalid('text');
    }
    sendJson(response, 201, { document: await knowledge.importDocument(workspace, title, text) });
    return;
  }
  if (sourceId !== undefined) {
    if (!hasFields(body, 'workspaceId', 'version')) throw invalid('body');
    const document = await knowledge.rollback(workspace, sourceId, versionValue(body.version));
    sendJson(response, 200, { document });
    return;
  }
  if (search) {
    if (!hasFields(body, 'workspaceId', 'question')) throw invalid('body');
    const question = knowledgeText(body.question, 'question', 300);
    sendJson(response, 200, await knowledge.search(workspace, question));
    return;
  }
  if (!hasFields(body, 'workspaceId', 'answerId', 'title')) throw invalid('body');
  const { answerId, title } = knowledgeSelection({ answerId: body.answerId, title: body.title });
  sendJson(response, 200, { plan: await knowledge.plan(workspace, answerId, title) });
}
