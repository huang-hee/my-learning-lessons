import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { ChatModel } from './model.ts';
import { chatRoute } from './routes/chat.ts';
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
export function buildApp({ model, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({ logger });

  app.get('/healthz', () => ({ ok: true }));

  app.register(chatRoute, { model, prefix: '/api' });
  return app;
}
// endregion build-app
