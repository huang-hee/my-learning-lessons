import type { Stage12RequestContext } from '@mll/contracts';
import type { IncomingMessage } from 'node:http';
import { BffError, invalid } from './errors.ts';
import { readSingleHeader } from './identity.ts';

export const MAX_JSON_BYTES = 64 * 1024;

/** 请求目标由客户端控制，解析失败时返回 null，例如 `//`。 */
export function requestUrl(request: IncomingMessage): URL | null {
  return URL.parse(`http://localhost${request.url ?? '/'}`);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasFields(value: unknown, ...fields: string[]): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && Array.from(value).length <= maxLength;
}

// 控制字符、文字方向控制符、零宽字符和行分隔符，和检查主体编号时拒绝的范围一致。
const HIDDEN_CHARACTERS =
  /[\p{Cc}\p{Bidi_Control}\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u;

/** 名称显示在一行里，看不见的字符会让它换行、倒序，或冒充另一个名称。 */
export function hasHiddenCharacters(value: string): boolean {
  return HIDDEN_CHARACTERS.test(value);
}

export function idValue(value: unknown, name: string): string {
  if (!isId(value)) throw invalid(name);
  return value;
}

export function stringValue(value: unknown, name: string, maxLength: number): string {
  if (!isText(value, maxLength)) throw invalid(name);
  return value;
}

export function queryId(url: URL, name: string): string {
  const values = url.searchParams.getAll(name);
  if (values.length !== 1) throw invalid(name);
  return idValue(values[0], name);
}

export function readIdempotencyKey(
  request: IncomingMessage,
  context: Stage12RequestContext,
): string {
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

export async function readBody(
  request: IncomingMessage,
  allowEmpty = false,
  maxBytes = MAX_JSON_BYTES,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // 超限后先退出迭代，保留连接用于发送 413。
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    const chunk = part as Buffer;
    size += chunk.length;
    if (size > maxBytes) throw new BffError(413, 'invalid_request', '请求体超过大小限制');
    chunks.push(chunk);
  }
  if (size === 0 && allowEmpty) return {};
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw invalid('body');
  }
  if (!isRecord(value)) throw invalid('body');
  return value;
}
