// 来自 2.7 的参考答案，原样带过来。
// 鉴权：与 2.19 规格相同的 Bearer 密钥。密钥对应哪个用户由启动时传入的表给出（2.14 换成真正的登录）。
// 这个文件是现成的，练习里不用改。
import type { FastifyInstance } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    /** 通过鉴权后的用户编号 */
    userId: string;
  }
}

/** 给 scope 里的所有路由加上鉴权；只加在 /api 这一层，/healthz 不受影响 */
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
        .send({ error: { code: 'unauthorized', message: '缺少或错误的密钥' } });
    }
    request.userId = userId;
  });
}
