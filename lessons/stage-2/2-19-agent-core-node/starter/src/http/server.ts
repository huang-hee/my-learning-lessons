import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { App } from '../app.ts';
import { streamEvents } from '../routes/events.ts';
import { getHealth } from '../routes/health.ts';
import { getNote, getNotes } from '../routes/notes.ts';
import { getRunById, postApproval, postCancel, postRun } from '../routes/runs.ts';
import { getSessionMessages } from '../routes/sessions.ts';
import { authenticate } from './auth.ts';
import { applyCors, handlePreflight } from './cors.ts';
import { ApiError, notFound } from './errors.ts';
import { sendJson } from './json.ts';
import { Router } from './router.ts';

const router = new Router()
  .add('POST', '/v1/runs', postRun)
  .add('GET', '/v1/runs/:runId', getRunById)
  .add('GET', '/v1/runs/:runId/events', streamEvents)
  .add('POST', '/v1/runs/:runId/cancel', postCancel)
  .add('POST', '/v1/runs/:runId/approvals/:callId', postApproval)
  .add('GET', '/v1/sessions/:sessionId/messages', getSessionMessages)
  .add('GET', '/v1/notes', getNotes)
  .add('GET', '/v1/notes/:noteId', getNote);

export function createHttpServer(app: App): Server {
  return createServer((request, response) => {
    handleRequest(app, request, response).catch((error: unknown) => {
      sendError(response, error);
    });
  });
}

// region 处理请求
/** 每个请求依次经过：跨域 → 预检 → 健康检查 → 鉴权 → 路由。 */
async function handleRequest(app: App, request: IncomingMessage, response: ServerResponse) {
  const url = parseTarget(request.url ?? '/');
  const method = request.method ?? 'GET';

  applyCors(request, response, app.corsOrigins);
  if (method === 'OPTIONS') {
    handlePreflight(request, response, app.corsOrigins);
    return;
  }
  if (method === 'GET' && url.pathname === '/healthz') {
    getHealth({ response });
    return;
  }

  // /v1/ 下先鉴权再找路由：没带密钥的请求看不到哪些路径存在
  if (!url.pathname.startsWith('/v1/')) throw notFound('接口');
  const owner = authenticate(request, app.apiKeyHashes);
  const route = router.match(method, url.pathname);
  if (route === undefined) throw notFound('接口');

  await route.handler({ app, request, response, url, params: route.params, owner });
}
// endregion 处理请求

/**
 * 解析请求行里的地址。直接写 `new URL(target, base)` 的话，`//` 会被当成「省略协议的地址」而抛错，
 * 所以先拼上来源再解析；仍然解析不了的按不存在的路径处理。
 */
function parseTarget(target: string): URL {
  const url = URL.parse(`http://localhost${target}`);
  if (url === null) throw notFound('接口');
  return url;
}

function sendError(response: ServerResponse, error: unknown): void {
  // 事件流已经开始输出后不能再改状态码，只能断开连接
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof ApiError) {
    sendJson(
      response,
      error.status,
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
      error.headers,
    );
    return;
  }
  console.error('处理请求时出现未预期的错误：', error);
  sendJson(response, 500, { error: { code: 'internal_error', message: '服务内部错误' } });
}
