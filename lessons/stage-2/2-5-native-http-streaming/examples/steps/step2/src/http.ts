import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChatTurn } from './model.ts';

// region http-error
/** 处理请求时抛出它，由 server.ts 统一变成 JSON 错误响应。2.8 会把错误统一成完整的模型 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
// endregion http-error

// region send-json
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(text)),
  });
  res.end(text);
}
// endregion send-json

// region read-json
/** 起始版本：把请求体全部读进内存再解析，不限大小 */
export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  // 请求体是一个可读流，数据一片片到，读完才能解析
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_request', '请求体不是合法的 JSON');
  }
}
// endregion read-json

// region parse-chat-request
/** 检查请求体是不是 { messages: [{ role, content }, …] }，不是就报 400 */
export function parseChatRequest(body: unknown): ChatTurn[] {
  const messages = (body as { messages?: unknown } | null)?.messages;
  const valid =
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.every(
      (item: { role?: unknown; content?: unknown } | null) =>
        (item?.role === 'user' || item?.role === 'assistant') && typeof item.content === 'string',
    );
  if (!valid) {
    throw new HttpError(
      400,
      'invalid_request',
      '请求体应为 { "messages": [{ "role": "user" | "assistant", "content": "…" }] }',
    );
  }
  return messages as ChatTurn[];
}
// endregion parse-chat-request
