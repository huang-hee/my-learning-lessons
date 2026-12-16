// 出自 2.7 分层与依赖注入（lessons/stage-2/2-7-layering-di/solution/src/http/auth.ts），
// 鉴权失败的响应体改用 errorBody，和其他错误同一个出口。
import type { FastifyInstance } from 'fastify';
import { errorBody } from '../error-handler.ts';
import { AppError } from '../errors.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** 通过鉴权后的用户编号 */
    userId: string;
  }
}

/** 给 scope 里的所有路由加上鉴权：Authorization: Bearer <密钥>，密钥对应哪个用户由 apiKeys 给出 */
export function addAuth(scope: FastifyInstance, apiKeys: ReadonlyMap<string, string>): void {
  scope.decorateRequest('userId', '');
  scope.addHook('onRequest', async (request, reply) => {
    // 方案名不区分大小写（Bearer、bearer 都行），和密钥之间至少一个空格
    const match = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '');
    const userId = match?.[1] === undefined ? undefined : apiKeys.get(match[1]);
    if (userId === undefined) {
      return reply
        .code(401)
        .header('WWW-Authenticate', 'Bearer')
        .send(errorBody(new AppError('unauthorized', '缺少或错误的密钥', 401)));
    }
    request.userId = userId;
  });
}
