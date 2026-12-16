import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { ChatModel } from './model.ts';
import { auth } from './plugins/auth.ts';
import { requestId, requestIdOptions } from './plugins/request-id.ts';
import { chatRoute } from './routes/chat.ts';
import { sessionRoutes } from './routes/sessions.ts';
import type { SessionStore } from './sessions.ts';

// region options
export interface AppOptions {
  model: ChatModel;
  sessions: SessionStore;
  /** 密钥 → 用户编号 */
  apiKeys: ReadonlyMap<string, string>;
  /** 日志：false 不打；判题传入 { stream } 收集日志行 */
  logger?: FastifyServerOptions['logger'];
}
// endregion options

// region build-app
export function buildApp({
  model,
  sessions,
  apiKeys,
  logger = false,
}: AppOptions): FastifyInstance {
  const app = Fastify({ logger, ...requestIdOptions });
  app.register(requestId);

  app.get('/healthz', () => ({ ok: true }));

  // /api 下的路由放进一个子作用域：鉴权只加在这一层，/healthz 不受影响
  app.register(
    (api, _options, done) => {
      api.register(auth, { apiKeys });
      api.register(chatRoute, { model });
      api.register(sessionRoutes, { sessions });
      done();
    },
    { prefix: '/api' },
  );
  return app;
}
// endregion build-app
