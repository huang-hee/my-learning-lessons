import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HttpError, parseChatRequest, readJson, sendJson } from './http.ts';
import type { ChatModel, ChatTurn } from './model.ts';
import { HEARTBEAT, sseEvent } from './sse.ts';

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
  const { model, maxBodyBytes = 1024 * 1024, heartbeatMs = 15_000 } = options;
  let closing = false;
  // endregion defaults

  // region create-server
  const server = createServer((req, res) => {
    // 关闭期间，一个请求结束后它的连接就空闲了：立刻关掉，不等 keep-alive 超时
    res.on('close', () => {
      if (closing) server.closeIdleConnections();
    });
    // 处理函数是 async 的，它抛出的错误要在这里接住；没人接的 Promise 出错会让整个进程退出
    handle(req, res).catch((error: unknown) => sendError(req, res, error));
  });
  // endregion create-server

  // region handle
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'POST' || pathname !== '/api/chat') {
      throw new HttpError(404, 'not_found', '接口不存在');
    }
    const messages = parseChatRequest(await readJson(req, maxBodyBytes));
    await streamReply(res, messages);
  }
  // endregion handle

  // region start-stream
  /** 发出响应头，开始定时发心跳；连接关闭时停掉心跳 */
  function startStream(res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // 不让浏览器和中间的代理缓存或攒着这个响应
      'Cache-Control': 'no-cache',
      // Nginx 默认会把上游的响应攒满缓冲区再转发，这个头让它逐片转发
      'X-Accel-Buffering': 'no',
    });
    const heartbeat = setInterval(() => res.write(HEARTBEAT), heartbeatMs);
    res.on('close', () => clearInterval(heartbeat));
  }
  // endregion start-stream

  // region stream-reply
  async function streamReply(res: ServerResponse, messages: ChatTurn[]): Promise<void> {
    // 客户端断开（关页面、点停止）时取消模型。正常结束时 close 也会触发，这时 writableFinished 为 true
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const { signal } = controller;

    try {
      for await (const text of model(messages, signal)) {
        // 拿到第一片才发响应头：在这之前出错还能回 500
        if (!res.headersSent) startStream(res);
        // write 返回 false：缓冲区满了，等客户端读走（drain）再向模型要下一片
        if (!res.write(sseEvent('delta', { text }))) await once(res, 'drain', { signal });
      }
      if (!res.headersSent) startStream(res);
      res.end(sseEvent('done', {}));
    } catch (error) {
      if (signal.aborted) return; // 客户端已经走了，没有人收回复
      console.error('生成回复时出错：', error);
      if (!res.headersSent) throw new HttpError(500, 'internal_error', '生成回复时出错');
      // 响应头已经发出，状态码改不了了：在流里发一条 error 事件，然后结束
      const body = { error: { code: 'internal_error', message: '生成回复时出错，回复不完整' } };
      res.end(sseEvent('error', body));
    }
  }
  // endregion stream-reply

  // region close
  async function close(timeoutMs = 10_000): Promise<void> {
    closing = true;
    // 停止接新连接，并关掉此刻空闲的连接；回调要等所有连接都关掉才执行
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    // 到时间还有请求没结束，就强制断开：它们的 close 事件会取消各自的模型
    const timer = setTimeout(() => server.closeAllConnections(), timeoutMs);
    await closed;
    clearTimeout(timer);
  }
  // endregion close

  return { server, close };
}

// region send-error
function sendError(req: IncomingMessage, res: ServerResponse, error: unknown): void {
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
  // 请求体还没读完就回复了：回复完关掉连接，不让 Node 为了复用连接把剩下的请求体读完
  const headers: Record<string, string> = req.complete ? {} : { Connection: 'close' };
  sendJson(res, status, { error: { code, message } }, headers);
}
// endregion send-error
