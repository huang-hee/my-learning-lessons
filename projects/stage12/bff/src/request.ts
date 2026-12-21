import type { IncomingMessage } from 'node:http';
import { BffError, invalid } from './errors.ts';

export const MAX_JSON_BYTES = 64 * 1024;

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

export async function readBody(
  request: IncomingMessage,
  allowEmpty = false,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // 超限后先退出迭代，保留连接用于发送 413。
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    const chunk = part as Buffer;
    size += chunk.length;
    if (size > MAX_JSON_BYTES) throw new BffError(413, 'invalid_request', '请求体超过大小限制');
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
