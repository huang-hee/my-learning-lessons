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
  const {
    requestId,
    tenantId,
    subjectId,
    scopes,
    credentialExpiresAt,
    traceparent,
    runId,
    idempotencyKey,
  } = value as Record<string, unknown>;
  return (
    isNonemptyString(requestId) &&
    isTenantId(tenantId) &&
    isSubjectId(subjectId) &&
    Array.isArray(scopes) &&
    scopes.every(isNonemptyString) &&
    (credentialExpiresAt === undefined ||
      (Number.isSafeInteger(credentialExpiresAt) && Number(credentialExpiresAt) >= 0)) &&
    [traceparent, runId, idempotencyKey].every(
      (item) => item === undefined || isNonemptyString(item),
    )
  );
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 租户编号：1～128 个可见 ASCII 字符，不含逗号。和 Edge 的 `valid_tenant`、契约包的 `tenantId` 是同一条规则。 */
export function isTenantId(value: unknown): value is string {
  return typeof value === 'string' && /^[!-+\x2D-~]{1,128}$/.test(value);
}

// 控制字符、文字方向控制符、零宽字符和行分隔符。Edge 收不到落单的代理项，这里一并拒绝。
const HIDDEN_IN_SUBJECT =
  /[\p{Cc}\p{Cs}\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u;

/**
 * 主体编号：1～128 个字符，首尾没有空白，不含控制字符和不可见字符。
 * 和 Edge、策略边车的 `valid_subject`、契约包的 `subjectId` 是同一条规则，要改就四处一起改。
 */
export function isSubjectId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    value.trim() === value &&
    Array.from(value).length <= 128 &&
    !HIDDEN_IN_SUBJECT.test(value)
  );
}

export function requireScope(context: Stage12RequestContext, scope: string): void {
  if (!context.scopes.includes(scope)) {
    throw new BffError(403, 'forbidden', '当前身份缺少操作权限');
  }
}
