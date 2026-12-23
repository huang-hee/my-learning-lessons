// HTTP 接口：就绪检查、指标、换票据、经网关发起任务。规格 3.1、3.2、6.2、第 9 节。
import { STATUS_CODES, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ApiKeys } from './auth.ts';
import type { Logger } from './logger.ts';
import type { Metrics } from './metrics.ts';
import { splitTarget } from './request-target.ts';
import type { SessionHubs } from './session-hub.ts';
import { TicketStoreUnavailable, type TicketStore } from './tickets.ts';
import { TodoError } from './todo.ts';
import { UpstreamError, type Upstream } from './upstream.ts';

// region 响应
export function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
  sendJson(res, status, { error: { code, message } });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

/**
 * 握手被拒绝：连接还是原始的套接字，自己写一个完整的 HTTP 响应再关掉。
 * end 只关掉写的这一半，对方不关时连接会一直占着，所以响应写出去之后再销毁
 */
export function rejectUpgrade(socket: Duplex, status: number, code: string, message: string): void {
  const body = JSON.stringify({ error: { code, message } });
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}\r\n` +
      'Connection: close\r\n' +
      'Content-Type: application/json\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    () => socket.destroy(),
  );
}
// endregion 响应

export interface HttpDeps {
  apiKeys: ApiKeys;
  tickets: TicketStore;
  upstream: Upstream;
  hubs: SessionHubs;
  metrics: Metrics;
  log: Logger;
}

const MAX_BODY_BYTES = 1024 * 1024;
/** 超限后最多再读掉这么多：请求体没读完就关闭连接，客户端看到的是连接被重置，收不到 413 */
const MAX_DISCARDED_BYTES = 8 * 1024 * 1024;

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    else if (size > MAX_BODY_BYTES + MAX_DISCARDED_BYTES) break;
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks);
}

export function createHttpHandler(deps: HttpDeps) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const route = `${req.method ?? 'GET'} ${splitTarget(req).path}`;
    try {
      switch (route) {
        case 'GET /healthz':
          return sendJson(res, 200, { status: 'ok' });
        case 'GET /metrics':
          res
            .writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
            .end(deps.metrics.render());
          return;
        case 'POST /v1/tickets':
          return await issueTicket(req, res, deps);
        case 'POST /v1/runs':
          return await createRun(req, res, deps);
        default:
          return sendError(res, 404, 'not_found', '接口不存在');
      }
    } catch (error) {
      // 起始代码里还没实现的部分：返回 501，消息里写着第几步、改哪个文件
      if (error instanceof TodoError && !res.headersSent)
        return sendError(res, 501, 'internal_error', error.message);
      deps.log.error({ err: (error as Error).message, route }, '处理请求出错');
      if (!res.headersSent) sendError(res, 500, 'internal_error', '网关内部错误');
      else res.destroy();
    }
  };
}

// region 换票据
async function issueTicket(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HttpDeps,
): Promise<void> {
  const apiKey = deps.apiKeys.fromRequest(req);
  // 请求体不用，但要读完，连接才能复用
  req.resume();
  if (apiKey === null) return sendError(res, 401, 'unauthorized', '缺少或错误的密钥');
  try {
    const { ticket, expiresAt } = await deps.tickets.issue(apiKey);
    sendJson(res, 201, { ticket, expires_at: expiresAt.toISOString() });
  } catch (error) {
    if (!(error instanceof TicketStoreUnavailable)) throw error;
    sendError(res, 503, 'service_unavailable', error.message);
  }
}
// endregion 换票据

// region 发起任务
async function createRun(req: IncomingMessage, res: ServerResponse, deps: HttpDeps): Promise<void> {
  // 先鉴权再读请求体：没带密钥的请求不该让网关先收下 1 MiB
  const apiKey = deps.apiKeys.fromRequest(req);
  if (apiKey === null) {
    req.resume();
    return sendError(res, 401, 'unauthorized', '缺少或错误的密钥');
  }
  const body = await readBody(req);
  if (body === null) return sendError(res, 413, 'payload_too_large', '请求体超过 1 MiB');
  const headers: Record<string, string> = { authorization: `Bearer ${apiKey}` };
  for (const name of ['content-type', 'idempotency-key']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  let upstream;
  try {
    upstream = await deps.upstream.createRun(headers, body);
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    return sendError(res, 502, 'upstream_unavailable', error.message);
  }
  res.writeHead(
    upstream.status,
    upstream.contentType === null ? {} : { 'Content-Type': upstream.contentType },
  );
  res.end(upstream.body);
  // 只有新建的任务才通知；200 是幂等重放，任务早就通知过了
  if (upstream.status === 201) void notifyRunCreated(apiKey, upstream.body, deps);
}

/** 任务已经建好、响应也已经发出：通知要再读一次会话消息，失败只记日志，不影响发起任务的人 */
async function notifyRunCreated(apiKey: string, body: Buffer, deps: HttpDeps): Promise<void> {
  try {
    const { run } = JSON.parse(body.toString('utf8')) as {
      run: { id: string; session_id: string };
    };
    await deps.hubs.runCreated(apiKey, run.session_id, run.id);
  } catch (error) {
    deps.log.warn({ err: (error as Error).message }, '任务已经发起，但没能通知会话的订阅者');
  }
}
// endregion 发起任务
