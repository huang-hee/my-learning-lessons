// region imports
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
// endregion imports

// region declare
declare module 'fastify' {
  interface FastifyRequest {
    /** 通过鉴权后的用户编号 */
    userId: string;
  }
}
// endregion declare

// region auth-plugin
export interface AuthOptions {
  /** 密钥 → 用户编号，启动时传入（2.14 换成真正的登录） */
  apiKeys: ReadonlyMap<string, string>;
}

const plugin: FastifyPluginCallback<AuthOptions> = (scope, { apiKeys }, done) => {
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
  done();
};

/** 鉴权插件：注册在哪个作用域，就管那个作用域（和它的子作用域）里的路由 */
export const auth = fp(plugin, { name: 'auth', fastify: '5.x' });
// endregion auth-plugin
