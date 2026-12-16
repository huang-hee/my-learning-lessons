import { Client } from 'pg';
import { createClient } from 'redis';
import { describe, expect, it } from 'vitest';
import { detectService, startPostgres, startRedis } from '../src/services/index.ts';
import { cleanEnv } from './services-helpers.ts';

/**
 * 按默认顺序找来源、真的起服务。在哪台机器上跑就测到哪种来源：
 * 本机装了程序时是本机实例；CI 的运行器上 PostgreSQL 是自带的程序、Redis 是真的 Docker 容器。
 */
const env = cleanEnv();
const [postgres, redis] = await Promise.all([
  detectService('postgres', { env }),
  detectService('redis', { env }),
]);

describe('按默认顺序找来源', () => {
  it.skipIf(!postgres.ok)(
    `PostgreSQL（这台机器上的来源：${postgres.source ?? '无'}）`,
    async () => {
      const pg = await startPostgres({ env });
      try {
        expect(pg.source).toBe(postgres.source);
        const client = new Client({ connectionString: pg.url });
        await client.connect();
        const result = await client.query<{ n: number }>('SELECT 1 + 1 AS n');
        expect(result.rows[0]).toEqual({ n: 2 });
        await client.end();
      } finally {
        await pg.stop();
      }
    },
    180_000,
  );

  it.skipIf(!redis.ok)(
    `Redis（这台机器上的来源：${redis.source ?? '无'}）`,
    async () => {
      const service = await startRedis({ env });
      try {
        expect(service.source).toBe(redis.source);
        const client = createClient({ url: service.url });
        client.on('error', () => {});
        await client.connect();
        expect(await client.incr('n')).toBe(1);
        client.destroy();
      } finally {
        await service.stop();
      }
    },
    180_000,
  );
});
