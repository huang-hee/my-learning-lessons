// region imports
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
// endregion imports

// region request-id-options
/** 合法的请求编号：1～128 个字母、数字或 . _ -，不会把换行、引号这类东西带进日志 */
const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * 传给 Fastify() 的选项。request.id 在创建请求对象时就定了，日志里的 reqId 也随之绑定，
 * 插件的钩子来不及改它，所以「沿用还是生成」只能放在这里。
 * requestIdHeader 关掉：它会照单全收请求头里的值，不做任何检查。
 */
export const requestIdOptions = {
  requestIdHeader: false,
  genReqId(request: IncomingMessage): string {
    const header = request.headers['x-request-id'];
    return typeof header === 'string' && VALID_REQUEST_ID.test(header) ? header : randomUUID();
  },
} as const;
// endregion request-id-options

// region request-id-plugin
/** 每个响应都带上 x-request-id，包括 401、404 和出错的响应 */
const plugin: FastifyPluginCallback = (app, _options, done) => {
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });
  done();
};

// fp 让钩子加在注册它的那个作用域上，而不是只在插件自己的子作用域里
export const requestId = fp(plugin, { name: 'request-id', fastify: '5.x' });
// endregion request-id-plugin
