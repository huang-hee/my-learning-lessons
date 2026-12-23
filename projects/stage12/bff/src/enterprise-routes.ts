import type {
  Stage12EnterpriseOverview,
  Stage12EnterpriseWebhookRequest,
  Stage12EnterpriseWebhookResponse,
  Stage12RequestContext,
} from '@mll/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  enterpriseSample,
  isEnterpriseDecision,
  isEnterpriseScenario,
  isEnterpriseTraceId,
  isPositiveInteger,
} from './enterprise-protocol.ts';
import { enterpriseReceiptFailure } from './enterprise-store.ts';
import { enterpriseUnavailable, type EnterpriseApi } from './enterprise.ts';
import { BffError, invalid, notFound, sendJson } from './errors.ts';
import { isSubjectId, isTenantId, readSingleHeader, requireScope } from './identity.ts';
import { hasFields, idValue, isId, queryId, readBody, readIdempotencyKey } from './request.ts';
import type { Store } from './store.ts';

const replayPath = /^\/v1\/enterprise\/receipts\/([A-Za-z0-9_-]+)\/replay$/;
const maxWebhookBytes = 16 * 1024;

function ticketSource(
  store: Store,
  owner: Pick<Stage12RequestContext, 'tenantId' | 'subjectId'>,
  workspaceId: string,
  runId: string | null,
): { ticketId: string; title: string } {
  if (runId === null) return enterpriseSample;
  const task = store.tasks.find(owner, runId)?.task;
  if (task?.workspaceId !== workspaceId) throw notFound();
  if (task.status !== 'succeeded' || !task.ticketId) {
    throw new BffError(409, 'invalid_request', '只有已完成并生成工单的任务可以关联企业回执');
  }
  return { ticketId: task.ticketId, title: task.title };
}

export async function routeEnterprise({
  request,
  response,
  url,
  context,
  edgeContext,
  store,
  enterprise,
}: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  context: Stage12RequestContext;
  edgeContext: string;
  store: Store;
  enterprise: EnterpriseApi | undefined;
}): Promise<void> {
  const { method } = request;
  const path = url.pathname;
  requireScope(context, 'runs:read');

  if (method === 'GET' && path === '/v1/enterprise') {
    const workspaceId = queryId(url, 'workspaceId');
    if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
    if (!enterprise) throw enterpriseUnavailable();
    const { connector, receipts } = await enterprise.overview({ workspaceId, edgeContext });
    const canWrite = context.scopes.includes('runs:write');
    const overview: Stage12EnterpriseOverview = {
      connector,
      receipts: receipts.map((receipt) => store.enterprise.project(receipt)),
      canWrite,
      canReplay: canWrite && context.scopes.includes('approvals:write'),
    };
    sendJson(response, 200, overview);
    return;
  }

  if (method !== 'POST') throw notFound();
  const connect = path === '/v1/enterprise/connect';
  const create = path === '/v1/enterprise/receipts';
  const replay = replayPath.exec(path);
  if (!connect && !create && !replay) throw notFound();
  requireScope(context, 'runs:write');
  if (replay) requireScope(context, 'approvals:write');
  const key = readIdempotencyKey(request, context);
  const body = await readBody(request);
  const workspaceId = idValue(body.workspaceId, 'workspaceId');
  if (!store.ownsWorkspace(context, workspaceId)) throw notFound();
  const ref = { workspaceId, edgeContext };

  if (connect) {
    if (!hasFields(body, 'workspaceId')) throw invalid('body');
    if (!enterprise) throw enterpriseUnavailable();
    sendJson(response, 200, { connector: await enterprise.connect(ref, key) });
    return;
  }
  if (create) {
    if (!hasFields(body, 'workspaceId', 'runId', 'decision', 'scenario')) throw invalid('body');
    const runId = body.runId === null ? null : idValue(body.runId, 'runId');
    const { decision, scenario } = body;
    if (!isEnterpriseDecision(decision)) throw invalid('decision');
    if (!isEnterpriseScenario(scenario)) throw invalid('scenario');
    const source = ticketSource(store, context, workspaceId, runId);
    if (!enterprise) throw enterpriseUnavailable();
    const { receipt, status } = await enterprise.create(
      ref,
      {
        workspaceId,
        runId,
        decision,
        scenario,
        ...source,
      },
      key,
    );
    sendJson(response, status, { receipt: store.enterprise.project(receipt) });
    return;
  }
  const eventId = idValue(replay?.[1], 'eventId');
  if (!hasFields(body, 'workspaceId', 'deliveryId')) throw invalid('body');
  const deliveryId = idValue(body.deliveryId, 'deliveryId');
  if (!enterprise) throw enterpriseUnavailable();
  const receipt = await enterprise.replay(ref, eventId, { workspaceId, deliveryId }, key);
  sendJson(response, 200, { receipt: store.enterprise.project(receipt) });
}

function isNonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isWebhook(value: unknown): value is Stage12EnterpriseWebhookRequest {
  return (
    hasFields(
      value,
      'eventId',
      'tenantId',
      'subjectId',
      'workspaceId',
      'runId',
      'ticketId',
      'externalId',
      'customerId',
      'decision',
      'scenario',
      'traceId',
      'deliveryId',
      'round',
      'attempt',
      'nonce',
    ) &&
    isId(value.eventId) &&
    isTenantId(value.tenantId) &&
    isSubjectId(value.subjectId) &&
    isId(value.workspaceId) &&
    (value.runId === null || isId(value.runId)) &&
    isId(value.ticketId) &&
    isId(value.externalId) &&
    isId(value.customerId) &&
    isEnterpriseDecision(value.decision) &&
    isEnterpriseScenario(value.scenario) &&
    isEnterpriseTraceId(value.traceId) &&
    isId(value.deliveryId) &&
    isPositiveInteger(value.round) &&
    isPositiveInteger(value.attempt) &&
    isNonempty(value.nonce)
  );
}

export async function receiveEnterpriseWebhook(
  request: IncomingMessage,
  response: ServerResponse,
  store: Store,
  requestId: string,
): Promise<void> {
  if (!/^application\/json(?:\s*;|$)/i.test(readSingleHeader(request, 'content-type') ?? '')) {
    throw invalid('Content-Type');
  }
  const payload = await readBody(request, false, maxWebhookBytes);
  if (!isWebhook(payload)) throw invalid('body');
  if (!store.ownsWorkspace(payload, payload.workspaceId)) throw notFound();
  const result = store.enterprise.consume(payload, requestId, () => {
    const source = ticketSource(store, payload, payload.workspaceId, payload.runId);
    if (source.ticketId !== payload.ticketId) {
      throw new BffError(409, 'invalid_request', '回执工单编号与工作台工单不一致');
    }
  });
  if (result === 'unavailable') {
    throw new BffError(503, 'upstream_unavailable', enterpriseReceiptFailure, true);
  }
  const outcome: Stage12EnterpriseWebhookResponse = { duplicate: result === 'duplicate' };
  sendJson(response, 200, outcome);
}
