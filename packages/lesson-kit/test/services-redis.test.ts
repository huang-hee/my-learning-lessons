import { existsSync } from 'node:fs';
import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectService,
  ServiceUnavailableError,
  startRedis,
  type RedisService,
} from '../src/services/index.ts';
import { LEASE_PREFIX } from '../src/services/redis.ts';
import { cleanEnv, isAlive, localRedis, NO_REDIS } from './services-helpers.ts';

async function withClient<T>(
  url: string,
  run: (client: RedisClientType) => Promise<T>,
): Promise<T> {
  const client: RedisClientType = createClient({ url });
  client.on('error', () => {});
  await client.connect();
  try {
    return await run(client);
  } finally {
    client.destroy();
  }
}

function dbOf(url: string): number {
  return Number(new URL(url).pathname.slice(1) || '0');
}

describe.skipIf(localRedis === undefined)(`本机安装的 Redis${NO_REDIS}`, () => {
  it('临时实例只监听 127.0.0.1、不落盘，结束后进程和目录都不在', async () => {
    const redis = await startRedis({ env: cleanEnv(), sources: ['local'] });
    expect(redis.source).toBe('local');
    expect(new URL(redis.url).hostname).toBe('127.0.0.1');
    const { pid, dir, save, bind } = await withClient(redis.url, async (client) => {
      const info = String(await client.info('server'));
      const config = await client.configGet(['dir', 'save', 'bind']);
      return {
        pid: Number(/process_id:(\d+)/.exec(info)?.[1]),
        dir: config['dir']!,
        save: config['save'],
        bind: config['bind'],
      };
    });
    expect(save).toBe('');
    expect(bind).toBe('127.0.0.1');
    expect(isAlive(pid)).toBe(true);
    await redis.stop();
    expect(isAlive(pid)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  }, 120_000);

  it('地址带随机密码，不带密码执行命令被拒绝', async () => {
    await using redis = await startRedis({ env: cleanEnv(), sources: ['local'] });
    const url = new URL(redis.url);
    expect(url.password).toMatch(/^[0-9a-f]{36}$/);
    url.password = '';
    const client: RedisClientType = createClient({
      url: url.toString(),
      socket: { reconnectStrategy: false },
    });
    client.on('error', () => {});
    const error = await client
      .connect()
      .then((connected) => connected.ping())
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    client.destroy();
    expect(error?.message).toMatch(/NOAUTH/);
  });

  it('flush 清空本次的数据', async () => {
    await using redis = await startRedis({ env: cleanEnv(), sources: ['local'] });
    await withClient(redis.url, (client) => client.set('k', 'v'));
    await redis.flush();
    expect(await withClient(redis.url, (client) => client.dbSize())).toBe(0);
  }, 120_000);
});

// 外部地址的基础实例用任意可用来源起：本机没有 Redis 时（如 CI）由 Docker 提供，线上也真的跑到
const baseSource = await detectService('redis', { env: cleanEnv() });

describe.skipIf(!baseSource.ok)(
  `外部地址（TEST_REDIS_URL），基础实例的来源：${baseSource.source ?? '无，跳过'}`,
  () => {
    let base: RedisService;
    beforeAll(async () => {
      base = await startRedis({ env: cleanEnv(), sources: ['local'] });
      // 0 号库和 2 号库放着「使用者自己的数据」
      await withClient(base.url, (client) => client.set('mine', '0'));
      await withClient(`${base.url}/2`, (client) => client.set('mine', '2'));
    }, 120_000);
    afterAll(async () => {
      await base?.stop();
    });

    it('同时 8 个判题各占一个空的编号库，互不影响；结束时清空自己的库，别人的数据不动', async () => {
      const env = cleanEnv({ TEST_REDIS_URL: base.url });
      const all = await Promise.all(Array.from({ length: 8 }, () => startRedis({ env })));
      const dbs = all.map((redis) => dbOf(redis.url));
      try {
        expect(all.every((redis) => redis.source === 'env')).toBe(true);
        expect(new Set(dbs).size).toBe(8);
        expect(dbs).not.toContain(0);
        expect(dbs).not.toContain(2);
        await Promise.all(
          all.map((redis, index) => withClient(redis.url, (c) => c.set('counter', String(index)))),
        );
        const values = await Promise.all(
          all.map((redis) => withClient(redis.url, (c) => c.get('counter'))),
        );
        expect(values).toEqual(all.map((_, index) => String(index)));
      } finally {
        await Promise.all(all.map((redis) => redis.stop()));
      }
      await withClient(base.url, async (client) => {
        for (const db of dbs) {
          await client.select(db);
          expect(await client.dbSize()).toBe(0);
        }
        await client.select(2);
        expect(await client.get('mine')).toBe('2');
        await client.select(0);
        expect(await client.get('mine')).toBe('0');
        // 占用编号库的连接都断开了
        const leases = (await client.clientList()).filter((item) =>
          item.name.startsWith(LEASE_PREFIX),
        );
        expect(leases).toEqual([]);
      });
    }, 120_000);

    it('没有空的编号库时报错，说明哪些库有数据', async () => {
      await withClient(base.url, async (client) => {
        for (let db = 1; db < 16; db += 1) {
          await client.select(db);
          await client.set('occupied', '1');
        }
      });
      try {
        const error = await startRedis({ env: cleanEnv({ TEST_REDIS_URL: base.url }) }).catch(
          (caught: unknown) => caught,
        );
        expect(error).toBeInstanceOf(ServiceUnavailableError);
        expect((error as Error).message).toContain('没有空闲的编号库');
        expect((error as Error).message).toContain('有数据');
      } finally {
        await withClient(base.url, async (client) => {
          for (let db = 1; db < 16; db += 1) {
            await client.select(db);
            if (db !== 2) await client.del('occupied');
          }
          await client.select(2);
          await client.del('occupied');
        });
      }
    }, 120_000);

    it('地址连不上时直接报错，写明是环境变量的问题', async () => {
      const error = await startRedis({
        env: cleanEnv({ TEST_REDIS_URL: 'redis://:secret@127.0.0.1:1' }),
      }).catch((caught: unknown) => caught);
      expect((error as Error).message).toContain('环境变量 TEST_REDIS_URL 设置了，但用不了');
      expect((error as Error).message).not.toContain('secret');
    }, 120_000);

    it('库上连着别的程序（哪怕库是空的）就不占它', async () => {
      // 模拟学习者自己的程序连着 1 号库，此刻库是空的
      const app: RedisClientType = createClient({ url: `${base.url}/1`, name: 'my-app' });
      app.on('error', () => {});
      await app.connect();
      try {
        const judge = await startRedis({ env: cleanEnv({ TEST_REDIS_URL: base.url }) });
        try {
          expect(dbOf(judge.url)).not.toBe(1);
        } finally {
          await judge.stop();
        }
      } finally {
        app.destroy();
      }
    });

    it('占用之后别的程序连上来写了数据，收尾时不清空，留下它的数据', async () => {
      const judge = await startRedis({ env: cleanEnv({ TEST_REDIS_URL: base.url }) });
      const db = dbOf(judge.url);
      const app: RedisClientType = createClient({ url: `${base.url}/${db}`, name: 'my-app' });
      app.on('error', () => {});
      await app.connect();
      try {
        await app.set('user-session', 'important');
        await judge.stop();
        expect(await app.get('user-session')).toBe('important');
      } finally {
        await app.del('user-session');
        app.destroy();
      }
    });
  },
);
