import type { Stage12RequestContext } from '@mll/contracts';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { BffError } from './errors.ts';

const utf8 = new TextDecoder('utf-8', { fatal: true });

export function readSingleHeader(request: IncomingMessage, name: string): string | undefined {
  const values = request.headersDistinct[name];
  return values?.length === 1 ? values[0] : undefined;
}

export function createInternalVerifier(token: string): (request: IncomingMessage) => boolean {
  const expected = Buffer.from(token);
  if (expected.length === 0) throw new Error('必须设置 BFF_INTERNAL_TOKEN');

  return (request) => {
    const header = readSingleHeader(request, 'x-edge-token');
    if (header === undefined) return false;
    const actual = Buffer.from(header);
    return actual.length === expected.length && timingSafeEqual(expected, actual);
  };
}

export function readContext(request: IncomingMessage): Stage12RequestContext {
  return readEdgeContext(request).context;
}

export function readEdgeContext(request: IncomingMessage): {
  context: Stage12RequestContext;
  encoded: string;
} {
  const encoded = readSingleHeader(request, 'x-edge-context');
  if (encoded !== undefined && /^[A-Za-z0-9_-]+$/.test(encoded)) {
    try {
      const decoded = Buffer.from(encoded, 'base64url');
      if (decoded.toString('base64url') === encoded) {
        const context: unknown = JSON.parse(utf8.decode(decoded));
        if (isRequestContext(context)) return { context, encoded };
      }
    } catch {
      // 解码与结构错误共享同一个响应。
    }
  }
  throw new BffError(401, 'unauthorized', '缺少有效的 Edge 请求上下文');
}

function isRequestContext(value: unknown): value is Stage12RequestContext {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { requestId, tenantId, subjectId, scopes, traceparent, runId, idempotencyKey } =
    value as Record<string, unknown>;
  return (
    isNonemptyString(requestId) &&
    isNonemptyString(tenantId) &&
    isNonemptyString(subjectId) &&
    Array.isArray(scopes) &&
    scopes.every(isNonemptyString) &&
    [traceparent, runId, idempotencyKey].every(
      (item) => item === undefined || isNonemptyString(item),
    )
  );
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function requireScope(context: Stage12RequestContext, scope: string): void {
  if (!context.scopes.includes(scope)) {
    throw new BffError(403, 'forbidden', '当前身份缺少操作权限');
  }
}
