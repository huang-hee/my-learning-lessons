import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HttpError, parseChatRequest, readJson, sendJson } from './http.ts';
import type { ChatModel, ChatTurn } from './model.ts';
import { sseEvent } from './sse.ts';

// region options
export interface ChatServerOptions {
  model: ChatModel;
  /** 请求体上限（字节），默认 1 MiB */
  maxBodyBytes?: number;
  /** 多久发一次心跳（毫秒），默认 15 秒 */
  heartbeatMs?: number;
}

export interface ChatServer {
  /** 底层的 http.Server，用它的 listen 监听端口 */
  readonly server: Server;
  /** 不再接新连接，等在途的请求结束；超过 timeoutMs（默认 10 秒）就断开它们 */
  close(timeoutMs?: number): Promise<void>;
}
// endregion options

export function createChatServer(options: ChatServerOptions): ChatServer {
  // region defaults
  // maxBodyBytes、heartbeatMs 后面的步骤才用到
  const { model } = options;
  // endregion defaults

  // region create-server
  const server = createServer((req, res) => {
    // 处理函数是 async 的，它抛出的错误要在这里接住；没人接的 Promise 出错会让整个进程退出
    handle(req, res).catch((error: unknown) => sendError(res, error));
  });
  // endregion create-server

  // region handle
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'POST' || pathname !== '/api/chat') {
      throw new HttpError(404, 'not_found', '接口不存在');
    }
    const messages = parseChatRequest(await readJson(req));
    await streamReply(res, messages);
  }
  // endregion handle

  // region stream-reply
  async function streamReply(res: ServerResponse, messages: ChatTurn[]): Promise<void> {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // 不让浏览器和中间的代理缓存或攒着这个响应
      'Cache-Control': 'no-cache',
      // Nginx 默认会把上游的响应攒满缓冲区再转发，这个头让它逐片转发
      'X-Accel-Buffering': 'no',
    });
    // signal 先随便给一个，第 2 步换成客户端断开时会取消的
    for await (const text of model(messages, new AbortController().signal)) {
      res.write(sseEvent('delta', { text }));
    }
    res.end(sseEvent('done', {}));
  }
  // endregion stream-reply

  // region close
  /** 起始版本：只是停止接新连接，等所有连接都关掉 */
  async function close(): Promise<void> {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  // endregion close

  return { server, close };
}

// region send-error
function sendError(res: ServerResponse, error: unknown): void {
  // 响应头已经发出时没法再回错误响应，只能断开
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const known = error instanceof HttpError;
  if (!known) console.error('处理请求时出现未预期的错误：', error);
  const { status, code, message } = known
    ? error
    : { status: 500, code: 'internal_error', message: '服务内部错误' };
  sendJson(res, status, { error: { code, message } });
}
// endregion send-error
