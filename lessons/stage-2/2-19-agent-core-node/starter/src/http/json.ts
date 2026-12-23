import type { IncomingMessage, ServerResponse } from 'node:http';
import { isWellFormed } from '../text.ts';
import { invalidRequest } from './errors.ts';

/** 请求体上限：本服务最大的合法请求约 8000 个字符，1 MiB 足够，再大直接拒绝。 */
const MAX_BODY_BYTES = 1024 * 1024;
/** 超限后最多再读掉这么多：请求体没读完就关闭连接，客户端看到的是连接被重置，收不到 400。 */
const MAX_DISCARDED_BYTES = 8 * 1024 * 1024;

/** 读取并解析 JSON 请求体；只接受 JSON 对象，数组、字符串等都算不合法。 */
export async function readJsonObject(request: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    const buffer = part as Buffer;
    size += buffer.length;
    if (size <= MAX_BODY_BYTES) parts.push(buffer);
    else if (size > MAX_BODY_BYTES + MAX_DISCARDED_BYTES) break;
  }
  if (size > MAX_BODY_BYTES) throw invalidRequest(['body'], '请求体过大');

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
  } catch {
    throw invalidRequest(['body'], '请求体不是合法的 JSON');
  }
  if (!isWellFormed(value)) {
    throw invalidRequest(['body'], '请求体的字符串里有落单的代理项');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalidRequest(['body'], '请求体必须是 JSON 对象');
  }
  return value as Record<string, unknown>;
}

export function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(text)),
  });
  response.end(text);
}
