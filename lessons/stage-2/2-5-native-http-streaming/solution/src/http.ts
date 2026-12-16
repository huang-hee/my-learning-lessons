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
/** 读完请求体并解析成 JSON。超过 maxBytes 立刻放弃，剩下的部分不再读 */
export async function readJson(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const tooLarge = new HttpError(413, 'payload_too_large', `请求体不能超过 ${maxBytes} 字节`);
  // 请求头里声明的长度已经超了，一个字节都不用读
  if (Number(req.headers['content-length']) > maxBytes) throw tooLarge;

  const chunks: Buffer[] = [];
  let size = 0;
  // 请求体是一个可读流，数据一片片到；没有 Content-Length 的分块请求只能边收边数
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge;
    chunks.push(chunk);
  }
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
