// 来自 2.7 的参考答案，原样带过来。
// 请求编号：请求带了合法的 x-request-id 就沿用，否则生成一个；写回响应头，日志里的字段名是 Fastify 默认的 reqId。
// 这个文件是现成的，练习里不用改。
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyInstance } from 'fastify';

const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** 传给 Fastify() 的选项。requestIdHeader 关掉：Fastify 照单全收请求头，不做任何检查 */
export const requestIdOptions = {
  requestIdHeader: false,
  genReqId(request: IncomingMessage): string {
    const header = request.headers['x-request-id'];
    return typeof header === 'string' && VALID_REQUEST_ID.test(header) ? header : randomUUID();
  },
} as const;

/** 每个响应都带上 x-request-id，包括出错和 404 的 */
export function addRequestIdHeader(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });
}
