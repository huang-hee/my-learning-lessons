import type {
  Stage12ErrorCode,
  Stage12KnowledgeDocument,
  Stage12KnowledgeDocumentVersion,
  Stage12KnowledgePlan,
  Stage12KnowledgeSearchResult,
  Stage12KnowledgeVersion,
} from '@mll/contracts';
import { BffError } from './errors.ts';
import {
  isCitations,
  isCount,
  isKnowledgeText,
  isPlan,
  MAX_DOCUMENT_BYTES,
} from './knowledge-plan.ts';
import { hasFields, isId, isRecord, MAX_JSON_BYTES } from './request.ts';

// 与 Edge 的下行上限一致，允许完整返回文档目录及版本历史。
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export interface KnowledgeWorkspace {
  edgeContext: string;
  workspaceId: string;
}

export interface KnowledgeApi {
  list(workspace: KnowledgeWorkspace): Promise<Stage12KnowledgeDocument[]>;
  importDocument(
    workspace: KnowledgeWorkspace,
    title: string,
    text: string,
  ): Promise<Stage12KnowledgeDocument>;
  readVersion(
    workspace: KnowledgeWorkspace,
    sourceId: string,
    version: number,
  ): Promise<Stage12KnowledgeDocumentVersion>;
  rollback(
    workspace: KnowledgeWorkspace,
    sourceId: string,
    version: number,
  ): Promise<Stage12KnowledgeDocument>;
  search(workspace: KnowledgeWorkspace, question: string): Promise<Stage12KnowledgeSearchResult>;
  plan(
    workspace: KnowledgeWorkspace,
    answerId: string,
    title: string,
  ): Promise<Stage12KnowledgePlan>;
}

export function knowledgeUnavailable(): BffError {
  return new BffError(503, 'upstream_unavailable', '知识服务暂不可用', true);
}

function invalidResponse(): BffError {
  return new BffError(502, 'upstream_unavailable', '知识服务返回无效响应或连接中断', true);
}

function isDocumentVersion(value: unknown): value is Stage12KnowledgeVersion {
  return (
    hasFields(value, 'version', 'chunkCount', 'createdAt') &&
    isCount(value.version) &&
    isCount(value.chunkCount, 0) &&
    typeof value.createdAt === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00)$/.test(value.createdAt) &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}

function isDocument(value: unknown): value is Stage12KnowledgeDocument {
  if (
    !hasFields(value, 'sourceId', 'title', 'activeVersion', 'versions') ||
    !isId(value.sourceId) ||
    !isKnowledgeText(value.title, 80) ||
    !isCount(value.activeVersion) ||
    !Array.isArray(value.versions) ||
    !value.versions.every(isDocumentVersion)
  ) {
    return false;
  }
  const versions = value.versions.map((item) => item.version);
  return (
    new Set(versions).size === versions.length &&
    versions.length > 0 &&
    versions.every((version) => version <= versions.length) &&
    versions.includes(value.activeVersion)
  );
}

function isOriginal(value: unknown): value is Stage12KnowledgeDocumentVersion {
  return (
    hasFields(value, 'sourceId', 'title', 'version', 'text') &&
    isId(value.sourceId) &&
    isKnowledgeText(value.title, 80) &&
    isCount(value.version) &&
    typeof value.text === 'string' &&
    value.text.isWellFormed() &&
    Buffer.byteLength(value.text) <= MAX_DOCUMENT_BYTES
  );
}

function isSearchResult(value: unknown): value is Stage12KnowledgeSearchResult {
  return (
    hasFields(value, 'answerId', 'question', 'status', 'answer', 'citations') &&
    isKnowledgeText(value.question, 300) &&
    isKnowledgeText(value.answer, MAX_JSON_BYTES) &&
    ((value.status === 'answered' && isId(value.answerId) && isCitations(value.citations)) ||
      (value.status === 'refused' &&
        value.answerId === null &&
        Array.isArray(value.citations) &&
        value.citations.length === 0))
  );
}

const businessErrors = new Map<number, Stage12ErrorCode>([
  [400, 'invalid_request'],
  [403, 'forbidden'],
  [404, 'not_found'],
  [413, 'invalid_request'],
  [422, 'invalid_request'],
]);

function toError(status: number, body: unknown): BffError {
  if (status === 503) return knowledgeUnavailable();
  if (status === 504) return new BffError(504, 'timeout', '知识服务响应超时', true);
  const code = businessErrors.get(status);
  if (
    code === undefined ||
    !isRecord(body) ||
    !isRecord(body.error) ||
    body.error.code !== code ||
    !isKnowledgeText(body.error.message, 300)
  ) {
    return invalidResponse();
  }
  // 内部凭据失效和服务错误由 BFF 报上游错误，避免被误作浏览器身份失效。
  const details =
    isRecord(body.error.details) && isKnowledgeText(body.error.details.field, 80)
      ? { field: body.error.details.field }
      : undefined;
  return new BffError(status, code, body.error.message, false, details);
}

async function readJson(response: Response): Promise<unknown> {
  if (
    response.body === null ||
    !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw invalidResponse();
  }

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    const chunk = part as Uint8Array;
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw invalidResponse();
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
  ) as unknown;
}

export function createKnowledgeApi({
  url,
  internalToken,
  timeoutMs = 5000,
}: {
  url: string;
  internalToken: string;
  timeoutMs?: number;
}): KnowledgeApi {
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
    throw new Error('知识服务需要本机 HTTP 地址和内部凭据');
  }

  async function request(
    workspace: KnowledgeWorkspace,
    path: string,
    status: number,
    options: { query?: Record<string, string>; body?: Record<string, unknown> } = {},
  ): Promise<unknown> {
    const endpoint = new URL(`/v1/knowledge/${path}`, base);
    const headers = new Headers({
      accept: 'application/json',
      'x-knowledge-token': internalToken,
      'x-edge-context': workspace.edgeContext,
    });
    const body =
      options.body === undefined
        ? undefined
        : JSON.stringify({ workspaceId: workspace.workspaceId, ...options.body });
    if (body === undefined) {
      endpoint.search = new URLSearchParams({
        workspaceId: workspace.workspaceId,
        ...options.query,
      }).toString();
    } else {
      if (Buffer.byteLength(body) > MAX_JSON_BYTES) {
        throw new BffError(413, 'invalid_request', '请求体超过大小限制');
      }
      headers.set('content-type', 'application/json');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body,
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.status === 503 || response.status === 504) {
        throw toError(response.status, undefined);
      }
      if (response.status !== status && !businessErrors.has(response.status)) {
        throw invalidResponse();
      }
      const data = await readJson(response);
      if (response.status !== status) throw toError(response.status, data);
      return data;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new BffError(504, 'timeout', '知识服务响应超时', true);
      }
      if (error instanceof BffError) throw error;
      throw invalidResponse();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  function document(body: unknown): Stage12KnowledgeDocument {
    if (!hasFields(body, 'document') || !isDocument(body.document)) throw invalidResponse();
    return body.document;
  }

  return {
    async list(workspace) {
      const body = await request(workspace, 'documents', 200);
      if (
        !hasFields(body, 'documents', 'canWrite') ||
        !Array.isArray(body.documents) ||
        !body.documents.every(isDocument) ||
        typeof body.canWrite !== 'boolean'
      ) {
        throw invalidResponse();
      }
      return body.documents;
    },
    async importDocument(workspace, title, text) {
      const result = document(
        await request(workspace, 'documents', 201, { body: { title, text } }),
      );
      if (result.title !== title) throw invalidResponse();
      return result;
    },
    async readVersion(workspace, sourceId, version) {
      const result = await request(workspace, `documents/${encodeURIComponent(sourceId)}`, 200, {
        query: { version: String(version) },
      });
      if (!isOriginal(result) || result.sourceId !== sourceId || result.version !== version) {
        throw invalidResponse();
      }
      return result;
    },
    async rollback(workspace, sourceId, version) {
      const path = `documents/${encodeURIComponent(sourceId)}/rollback`;
      const result = document(await request(workspace, path, 200, { body: { version } }));
      if (result.sourceId !== sourceId || result.activeVersion !== version) throw invalidResponse();
      return result;
    },
    async search(workspace, question) {
      const result = await request(workspace, 'search', 200, { body: { question } });
      if (!isSearchResult(result) || result.question !== question) throw invalidResponse();
      return result;
    },
    async plan(workspace, answerId, title) {
      const body = await request(workspace, 'plans', 200, { body: { answerId, title } });
      if (
        !hasFields(body, 'plan') ||
        !isPlan(body.plan) ||
        body.plan.answerId !== answerId ||
        body.plan.arguments.title !== title
      ) {
        throw invalidResponse();
      }
      return body.plan;
    },
  };
}
