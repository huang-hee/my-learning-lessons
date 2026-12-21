import type {
  Stage12EnterpriseAttempt,
  Stage12EnterpriseConnector,
  Stage12EnterpriseCreateRequest,
  Stage12EnterpriseDelivery,
  Stage12EnterpriseReplayRequest,
  Stage12ErrorCode,
} from '@mll/contracts';
import { BffError } from './errors.ts';
import {
  isEnterpriseDecision,
  isEnterpriseScenario,
  isEnterpriseTraceId,
  isPositiveInteger,
  type EnterpriseReceipt,
} from './enterprise-protocol.ts';
import { hasFields, isId, isRecord, isText } from './request.ts';

interface EnterpriseRef {
  workspaceId: string;
  edgeContext: string;
}

type EnterpriseSubmission = Stage12EnterpriseCreateRequest &
  Pick<EnterpriseReceipt, 'ticketId' | 'title'>;

export interface EnterpriseApi {
  overview(ref: EnterpriseRef): Promise<{
    connector: Stage12EnterpriseConnector | null;
    receipts: EnterpriseReceipt[];
  }>;
  connect(ref: EnterpriseRef, key: string): Promise<Stage12EnterpriseConnector>;
  create(
    ref: EnterpriseRef,
    submission: EnterpriseSubmission,
    key: string,
  ): Promise<{ receipt: EnterpriseReceipt; status: 200 | 201 }>;
  replay(
    ref: EnterpriseRef,
    eventId: string,
    submission: Stage12EnterpriseReplayRequest,
    key: string,
  ): Promise<EnterpriseReceipt>;
}

const maxResponseBytes = 8 * 1024 * 1024;
const enterprisePath = '/v1/enterprise';
const receiptsPath = `${enterprisePath}/receipts`;

export function enterpriseUnavailable(): BffError {
  return new BffError(503, 'upstream_unavailable', '企业连接服务暂时不可用', true);
}

function invalidResponse(): BffError {
  return new BffError(502, 'upstream_unavailable', '企业连接服务返回无效响应', true);
}

function isDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isConnector(value: unknown): value is Stage12EnterpriseConnector {
  return (
    hasFields(value, 'name', 'connectedAt') &&
    value.name === '华东审批中心' &&
    isDate(value.connectedAt)
  );
}

function isAttempt(value: unknown): value is Stage12EnterpriseAttempt {
  return (
    hasFields(value, 'attempt', 'occurredAt', 'httpStatus', 'message') &&
    isPositiveInteger(value.attempt) &&
    isDate(value.occurredAt) &&
    (value.httpStatus === 0 ||
      (isPositiveInteger(value.httpStatus) &&
        value.httpStatus >= 100 &&
        value.httpStatus <= 599)) &&
    typeof value.message === 'string'
  );
}

const deliveryStatuses = new Set(['pending', 'retry_wait', 'delivered', 'dead_letter']);

function isDelivery(value: unknown): value is Stage12EnterpriseDelivery {
  return (
    hasFields(value, 'deliveryId', 'round', 'requestId', 'status', 'createdAt', 'attempts') &&
    isId(value.deliveryId) &&
    isPositiveInteger(value.round) &&
    isText(value.requestId, 255) &&
    typeof value.status === 'string' &&
    deliveryStatuses.has(value.status) &&
    isDate(value.createdAt) &&
    Array.isArray(value.attempts) &&
    value.attempts.every((attempt, index) => isAttempt(attempt) && attempt.attempt === index + 1)
  );
}

function isReceipt(value: unknown, workspaceId: string): value is EnterpriseReceipt {
  return (
    hasFields(
      value,
      'eventId',
      'workspaceId',
      'runId',
      'ticketId',
      'title',
      'externalId',
      'customerId',
      'decision',
      'scenario',
      'traceId',
      'createdAt',
      'deliveries',
    ) &&
    value.workspaceId === workspaceId &&
    isId(value.eventId) &&
    (value.runId === null || isId(value.runId)) &&
    isId(value.ticketId) &&
    isText(value.title, 200) &&
    isId(value.externalId) &&
    isId(value.customerId) &&
    isEnterpriseDecision(value.decision) &&
    isEnterpriseScenario(value.scenario) &&
    isEnterpriseTraceId(value.traceId) &&
    isDate(value.createdAt) &&
    Array.isArray(value.deliveries) &&
    value.deliveries.length > 0 &&
    value.deliveries.every(
      (delivery, index) => isDelivery(delivery) && delivery.round === index + 1,
    )
  );
}

async function readJson(response: Response): Promise<unknown> {
  if (
    response.body === null ||
    !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw invalidResponse();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    const chunk = part as Uint8Array;
    size += chunk.byteLength;
    if (size > maxResponseBytes) throw invalidResponse();
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
  ) as unknown;
}

function upstreamError(status: number, body: unknown): BffError {
  if (!isRecord(body) || !isText(body.message, 255)) return invalidResponse();
  const codes = new Map<number, Stage12ErrorCode>([
    [400, 'invalid_request'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, body.message === '幂等键已用于另一条请求' ? 'idempotency_conflict' : 'invalid_request'],
    [429, 'rate_limited'],
  ]);
  const code = codes.get(status);
  return code === undefined
    ? invalidResponse()
    : new BffError(status, code, body.message, status === 429);
}

export function createEnterpriseApi({
  url,
  internalToken,
  timeoutMs = 5000,
}: {
  url: string;
  internalToken: string;
  timeoutMs?: number;
}): EnterpriseApi {
  const base = new URL(url);
  if (
    base.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname) ||
    base.pathname !== '/' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !internalToken.trim()
  ) {
    throw new Error('企业连接服务需要本机 HTTP 地址和内部凭据');
  }

  async function request(
    ref: EnterpriseRef,
    path: string,
    write?: { body: object; key: string },
  ): Promise<{ data: unknown; status: 200 | 201 }> {
    const endpoint = new URL(path, base);
    const headers = new Headers({
      accept: 'application/json',
      'x-enterprise-token': internalToken,
      'x-edge-context': ref.edgeContext,
    });
    if (write) {
      headers.set('content-type', 'application/json');
      headers.set('idempotency-key', write.key);
    } else {
      endpoint.searchParams.set('workspaceId', ref.workspaceId);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let received = false;
    try {
      const response = await fetch(endpoint, {
        method: write ? 'POST' : 'GET',
        headers,
        body: write ? JSON.stringify(write.body) : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });
      received = true;
      const { status } = response;
      if (status === 503) throw enterpriseUnavailable();
      const data = await readJson(response);
      if (status === 200 || (status === 201 && path === receiptsPath)) return { data, status };
      throw upstreamError(status, data);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new BffError(504, 'timeout', '企业连接服务响应超时', true);
      }
      if (error instanceof BffError) throw error;
      throw received ? invalidResponse() : enterpriseUnavailable();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  return {
    async overview(ref) {
      const { data } = await request(ref, enterprisePath);
      if (
        !hasFields(data, 'connector', 'receipts') ||
        (data.connector !== null && !isConnector(data.connector)) ||
        !Array.isArray(data.receipts) ||
        !data.receipts.every((value) => isReceipt(value, ref.workspaceId)) ||
        new Set(data.receipts.map(({ eventId }) => eventId)).size !== data.receipts.length
      )
        throw invalidResponse();
      const { connector, receipts } = data;
      return { connector, receipts };
    },
    async connect(ref, key) {
      const { data } = await request(ref, `${enterprisePath}/connect`, {
        body: { workspaceId: ref.workspaceId },
        key,
      });
      if (!hasFields(data, 'connector') || !isConnector(data.connector)) throw invalidResponse();
      return data.connector;
    },
    async create(ref, submission, key) {
      const { data, status } = await request(ref, receiptsPath, { body: submission, key });
      if (!hasFields(data, 'receipt') || !isReceipt(data.receipt, ref.workspaceId))
        throw invalidResponse();
      const { receipt } = data;
      const matches = ['runId', 'ticketId', 'title', 'decision', 'scenario'] as const;
      if (matches.some((field) => receipt[field] !== submission[field])) throw invalidResponse();
      return { receipt, status };
    },
    async replay(ref, eventId, submission, key) {
      const { data } = await request(ref, `${receiptsPath}/${encodeURIComponent(eventId)}/replay`, {
        body: submission,
        key,
      });
      if (
        !hasFields(data, 'receipt') ||
        !isReceipt(data.receipt, ref.workspaceId) ||
        data.receipt.eventId !== eventId ||
        !data.receipt.deliveries.some(
          (delivery, index, deliveries) =>
            delivery.deliveryId === submission.deliveryId &&
            delivery.status === 'dead_letter' &&
            index + 1 < deliveries.length,
        )
      )
        throw invalidResponse();
      return data.receipt;
    },
  };
}
