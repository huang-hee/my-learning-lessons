// 来自 2.7 的参考答案，这一节在它上面改。
// region config
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { buildApp } from './app.ts';
import { echoModel } from './echo-model.ts';
import { createMemorySessionRepository } from './repositories/memory.ts';
import { createSqliteSessionRepository } from './repositories/sqlite.ts';
import { createReplyService } from './reply-service.ts';
import { createSessionService } from './session-service.ts';

export type ServerConfig = {
  apiKeys: ReadonlyMap<string, string>;
  logger?: FastifyServerOptions['logger'];
} & ({ store: 'memory' } | { store: 'sqlite'; dbPath: string });
// endregion config

// region compose
/** 组装根：整个程序里唯一知道「用哪种存储、用真的时钟」的地方 */
export function createServer(config: ServerConfig): FastifyInstance {
  const sqlite = config.store === 'sqlite' ? createSqliteSessionRepository(config.dbPath) : null;
  const repository = sqlite ?? createMemorySessionRepository();
  const sessions = createSessionService({
    repository,
    now: () => new Date(),
    newId: (prefix) => `${prefix}_${randomBytes(12).toString('base64url')}`,
  });
  const replies = createReplyService({ sessions, repository, model: echoModel });
  const app = buildApp({ sessions, replies, apiKeys: config.apiKeys, logger: config.logger });
  // 谁打开的谁关：服务关闭时关掉数据库
  if (sqlite !== null) {
    app.addHook('onClose', (_instance, done) => {
      sqlite.close();
      done();
    });
  }
  return app;
}
// endregion compose

// region cli
/** API_KEYS 的格式：密钥:用户编号,密钥:用户编号 */
function parseApiKeys(text: string): Map<string, string> {
  const keys = new Map<string, string>();
  for (const pair of text.split(',')) {
    const [key = '', userId = ''] = pair.split(':').map((part) => part.trim());
    if (key !== '' && userId !== '') keys.set(key, userId);
  }
  return keys;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      store: { type: 'string', default: 'memory' },
      db: { type: 'string', default: 'data/sessions.db' },
      port: { type: 'string', default: process.env['PORT'] ?? '5431' },
    },
  });
  if (values.store !== 'memory' && values.store !== 'sqlite') {
    throw new Error(`--store 只能是 memory 或 sqlite，收到的是 ${values.store}`);
  }
  const app = createServer({
    apiKeys: parseApiKeys(process.env['API_KEYS'] ?? 'demo-key:user_1,demo-key-2:user_2'),
    logger: true,
    ...(values.store === 'sqlite' ? { store: 'sqlite', dbPath: values.db } : { store: 'memory' }),
  });
  const address = await app.listen({ host: '127.0.0.1', port: Number(values.port) });
  console.log(`会话服务已启动：${address}，存储：${values.store}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close());
  }
}

if (import.meta.main) await main();
// endregion cli
