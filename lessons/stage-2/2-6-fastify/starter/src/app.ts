import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { ChatModel } from './model.ts';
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
/** 起始版本：只有健康检查。/api 下的接口在后面几步加上 */
export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/healthz', () => ({ ok: true }));

  return app;
}
// endregion build-app
