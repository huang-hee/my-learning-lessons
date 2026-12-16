// 来自 2.7 的参考答案，这一节在它上面改。
// region imports
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { addAuth } from './http/auth.ts';
import { addRequestIdHeader, requestIdOptions } from './http/request-id.ts';
import { registerErrorHandler } from './error-handler.ts';
import { addReplyRoute } from './http/reply-route.ts';
import { addSessionRoutes } from './http/routes.ts';
import type { ReplyService } from './reply-service.ts';
import type { SessionService } from './session-service.ts';

export interface AppOptions {
  /** 服务从外面传进来：app 不知道它背后是内存还是 SQLite */
  sessions: SessionService;
  replies: ReplyService;
  /** 密钥 → 用户编号 */
  apiKeys: ReadonlyMap<string, string>;
  logger?: FastifyServerOptions['logger'];
}

// endregion imports

// region app
export function buildApp({
  sessions,
  replies,
  apiKeys,
  logger = false,
}: AppOptions): FastifyInstance {
  const app = Fastify({ logger, ...requestIdOptions });
  addRequestIdHeader(app);
  // 设在根实例上：所有路由、钩子、404 都由它处理
  registerErrorHandler(app);

  app.get('/healthz', () => ({ ok: true }));
  // /api 下的路由放进一个子作用域：鉴权钩子只加在这一层，/healthz 不受影响
  app.register(
    (api, _options, done) => {
      addAuth(api, apiKeys);
      addSessionRoutes(api, sessions);
      addReplyRoute(api, replies);
      done();
    },
    { prefix: '/api' },
  );
  return app;
}
// endregion app
