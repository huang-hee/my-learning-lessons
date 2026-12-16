// 组装根：把存储、时钟、编号生成器交给服务，再把服务接到 HTTP 上。出自 2.7、2.8 的 app.ts。
// region app
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registerErrorHandler } from './error-handler.ts';
import { addAuth } from './http/auth.ts';
import { addSessionRoutes } from './http/routes.ts';
import { createSessionService } from './session-service.ts';
import type { Store } from './store.ts';

export interface AppOptions {
  /** 内存版（createMemoryStore）或 PostgreSQL 版（createPgStore） */
  store: Store;
  /** 密钥 → 用户编号 */
  apiKeys: ReadonlyMap<string, string>;
  /** 下面三个不传时用真的时钟、随机编号、默认额度 */
  now?: () => Date;
  newId?: (prefix: 'ses' | 'msg') => string;
  messageQuota?: number;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp({
  store,
  apiKeys,
  now = () => new Date(),
  newId = (prefix) => `${prefix}_${randomUUID()}`,
  messageQuota,
  logger = false,
}: AppOptions): FastifyInstance {
  const sessions = createSessionService({
    store,
    now,
    newId,
    ...(messageQuota === undefined ? {} : { messageQuota }),
  });
  const app = Fastify({ logger });
  registerErrorHandler(app);
  app.get('/healthz', () => ({ ok: true }));
  // /api 下的路由放进一个子作用域：鉴权只加在这一层，/healthz 不受影响
  app.register(
    (api, _options, done) => {
      addAuth(api, apiKeys);
      addSessionRoutes(api, sessions);
      done();
    },
    { prefix: '/api' },
  );
  return app;
}
// endregion app
