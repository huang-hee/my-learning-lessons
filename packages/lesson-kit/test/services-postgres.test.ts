import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ServiceUnavailableError,
  startPostgres,
  type PostgresService,
} from '../src/services/index.ts';
import { childPids } from '../src/services/instance.ts';
import {
  cleanEnv,
  isAlive,
  isWindows,
  localPostgres,
  NO_POSTGRES,
  tempDir,
  until,
} from './services-helpers.ts';

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * 系统里现有 System V 信号量的键。只有 macOS 的 PostgreSQL 用它，
 * Linux 上用的是不会留在系统里的 POSIX 信号量，返回空集合
 */
function semaphoreKeys(): Set<number> {
  if (process.platform !== 'darwin') return new Set();
  const { stdout } = spawnSync('ipcs', ['-s'], { encoding: 'utf8' });
  return new Set([...stdout.matchAll(/\b0x[0-9a-f]{8}\b/gi)].map(([key]) => Number(key)));
}

async function databaseNames(url: string): Promise<string[]> {
  return withClient(url, async (client) =>
    (await client.query<{ datname: string }>('SELECT datname FROM pg_database')).rows.map(
      (row) => row.datname,
    ),
  );
}

describe.skipIf(localPostgres === undefined)(`本机安装的 PostgreSQL${NO_POSTGRES}`, () => {
  it('在临时目录起一个只监听 127.0.0.1 随机端口的实例，结束后进程和目录都不在', async () => {
    const pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
    expect(pg.source).toBe('local');
    expect(Number(pg.version.split('.')[0])).toBeGreaterThanOrEqual(16);
    const url = new URL(pg.url);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port).not.toBe('5432');

    const settings = await withClient(pg.url, async (client) => {
      const read = async (name: string) =>
        (await client.query<{ value: string }>('SELECT current_setting($1) AS value', [name]))
          .rows[0]!.value;
      return {
        listen: await read('listen_addresses'),
        sockets: await read('unix_socket_directories'),
        dataDir: await read('data_directory'),
      };
    });
    expect(settings.listen).toBe('127.0.0.1');
    // 不开 Unix 套接字，不和本机已有的服务抢 /tmp/.s.PGSQL.5432
    expect(settings.sockets).toBe('');
    const realTmp = realpathSync(tmpdir());
    expect(settings.dataDir.startsWith(realTmp) || settings.dataDir.startsWith(tmpdir())).toBe(
      true,
    );
    const serverPid = Number(
      readFileSync(join(settings.dataDir, 'postmaster.pid'), 'utf8').split('\n')[0],
    );
    expect(isAlive(serverPid)).toBe(true);

    await pg.stop();
    expect(isAlive(serverPid)).toBe(false);
    expect(isAlive(pg.pid)).toBe(false);
    expect(existsSync(join(settings.dataDir, '..'))).toBe(false);
    // 重复调用没有副作用
    await pg.stop();
  }, 120_000);

  it('createDatabase 建出互不影响的库，drop 删掉它', async () => {
    await using pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
    const a = await pg.createDatabase();
    const b = await pg.createDatabase();
    expect(a.name).not.toBe(b.name);
    for (const db of [a, b]) {
      await withClient(db.url, async (client) => {
        await client.query('CREATE TABLE sessions (id text PRIMARY KEY)');
        await client.query("INSERT INTO sessions VALUES ('only-here')");
      });
    }
    await a.drop();
    const names = await databaseNames(pg.url);
    expect(names).not.toContain(a.name);
    expect(names).toContain(b.name);
  }, 120_000);

  it('await pool.end() 之后马上 stop，连接池的连接不会收到「服务端断开」的报错', async () => {
    // pg 的 Pool.end() 不等连接真正关闭就返回；收尾时要先等它们断开，否则测试进程会因为没人处理的 error 事件崩掉
    for (let round = 0; round < 5; round += 1) {
      const pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
      const pool = new Pool({ connectionString: pg.url, max: 5 });
      await Promise.all(Array.from({ length: 10 }, () => pool.query('SELECT pg_sleep(0.01)')));
      await pool.end();
      await pg.stop();
    }
  }, 120_000);

  it('并行起 8 个实例，端口和目录互不冲突', async () => {
    const started = Date.now();
    const all = await Promise.all(
      Array.from({ length: 8 }, () => startPostgres({ env: cleanEnv(), sources: ['local'] })),
    );
    const elapsed = Date.now() - started;
    try {
      expect(new Set(all.map((pg) => pg.url)).size).toBe(8);
      await Promise.all(
        all.map((pg, index) =>
          withClient(pg.url, async (client) => {
            await client.query('CREATE TABLE marker (n int)');
            await client.query('INSERT INTO marker VALUES ($1)', [index]);
            const rows = (await client.query<{ n: number }>('SELECT n FROM marker')).rows;
            expect(rows).toEqual([{ n: index }]);
          }),
        ),
      );
    } finally {
      await Promise.all(all.map((pg) => pg.stop()));
    }
    for (const pg of all) expect(isAlive(pg.pid)).toBe(false);
    // 只记录，不断言：数字取决于机器
    console.info(`8 个 PostgreSQL 实例并行启动用时 ${elapsed} 毫秒`);
  }, 120_000);

  it('真实驱动：两个连接在可串行化隔离级别下并发改同一行，后提交的一方得到 40001', async () => {
    await using pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
    await withClient(pg.url, async (client) => {
      await client.query('CREATE TABLE quota (user_id text PRIMARY KEY, remaining int NOT NULL)');
      await client.query("INSERT INTO quota VALUES ('u1', 1)");
    });
    const first = new Client({ connectionString: pg.url });
    const second = new Client({ connectionString: pg.url });
    await Promise.all([first.connect(), second.connect()]);
    try {
      await first.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      await second.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      // 两边都先读到「还剩 1 次」
      const read = "SELECT remaining FROM quota WHERE user_id = 'u1'";
      expect((await first.query(read)).rows[0]).toEqual({ remaining: 1 });
      expect((await second.query(read)).rows[0]).toEqual({ remaining: 1 });
      await first.query("UPDATE quota SET remaining = remaining - 1 WHERE user_id = 'u1'");
      // 第二个连接的更新要等第一个事务结束，第一个提交后它失败
      const blocked = second
        .query("UPDATE quota SET remaining = remaining - 1 WHERE user_id = 'u1'")
        .then(
          () => undefined,
          (error: unknown) => error as { code?: string },
        );
      await first.query('COMMIT');
      const error = await blocked;
      expect(error?.code).toBe('40001');
      await second.query('ROLLBACK');
    } finally {
      await Promise.all([first.end(), second.end()]);
    }
    await withClient(pg.url, async (client) => {
      expect(
        (await client.query("SELECT remaining FROM quota WHERE user_id = 'u1'")).rows[0],
      ).toEqual({
        remaining: 0,
      });
    });
  }, 120_000);

  it('地址带随机密码，不带密码连不上', async () => {
    await using pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
    const url = new URL(pg.url);
    expect(url.password).toMatch(/^[0-9a-f]{36}$/);
    url.password = '';
    const error = await withClient(url.toString(), () => Promise.resolve()).then(
      () => undefined,
      (caught: unknown) => caught as Error,
    );
    // 服务端要求密码认证（SCRAM），不带密码时 pg 在客户端就报错
    expect(error?.message).toMatch(/password/i);
  }, 120_000);

  it.skipIf(isWindows)(
    '启动失败时临时目录也删掉',
    async () => {
      const bin = tempDir('fake-pg-bin-');
      const tmp = tempDir('pg-tmp-');
      writeFileSync(join(bin, 'initdb'), '#!/bin/sh\nexit 0\n');
      writeFileSync(
        join(bin, 'postgres'),
        '#!/bin/sh\n[ "$1" = "--version" ] && { echo "postgres (PostgreSQL) 18.0"; exit 0; }\necho "FATAL: 模拟启动失败" >&2\nexit 1\n',
      );
      chmodSync(join(bin, 'initdb'), 0o755);
      chmodSync(join(bin, 'postgres'), 0o755);
      const error = await startPostgres({
        env: cleanEnv({ PATH: `${bin}:${process.env['PATH'] ?? ''}`, TMPDIR: tmp }),
        sources: ['local'],
      }).then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
      expect(error?.message).toContain('模拟启动失败');
      expect(readdirSync(tmp)).toEqual([]);
    },
    120_000,
  );

  it.skipIf(isWindows)(
    '主进程被 kill -9 后，收尾时清掉它留下的共享内存和信号量',
    async () => {
      const semaphoresBefore = semaphoreKeys();
      const pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
      const dataDir = await withClient(pg.url, async (client) =>
        String(
          (await client.query<{ d: string }>("SELECT current_setting('data_directory') AS d"))
            .rows[0]!.d,
        ),
      );
      const lines = readFileSync(join(dataDir, 'postmaster.pid'), 'utf8').split('\n');
      const postmaster = Number(lines[0]);
      const [key = 0, id = 0] = (lines[6] ?? '').trim().split(/\s+/).map(Number);
      expect(id).toBeGreaterThan(0);
      // 信号量的键从共享内存的键往后排。键取自数据目录的 inode，别的实例的键可能正好相邻，
      // 所以只认这个实例启动以后才出现的
      const ownSemaphores = [...semaphoreKeys()].filter(
        (value) => value > key && value <= key + 32 && !semaphoresBefore.has(value),
      );
      if (process.platform === 'darwin') expect(ownSemaphores).not.toHaveLength(0);
      // 先结束主进程：先结束子进程的话，主进程会立刻重启其余子进程，名单就过期了。
      // 主进程没了以后子进程会自己退出，可能赶在这里之前
      const children = childPids(postmaster);
      process.kill(postmaster, 'SIGKILL');
      for (const pid of children) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // 已经退出
        }
      }
      // 看护进程发现服务没了，自己收尾后退出
      await until(() => !isAlive(pg.pid), '看护进程收尾后退出');
      expect(existsSync(dataDir)).toBe(false);
      const memory = spawnSync('ipcs', ['-m'], { encoding: 'utf8' }).stdout;
      expect(memory.split(/\s+/)).not.toContain(String(id));
      const left = semaphoreKeys();
      expect(ownSemaphores.filter((value) => left.has(value))).toEqual([]);
      await pg.stop();
    },
    120_000,
  );

  describe('外部地址（TEST_DATABASE_URL）', () => {
    let base: PostgresService;
    beforeAll(async () => {
      base = await startPostgres({ env: cleanEnv(), sources: ['local'] });
      await withClient(base.url, async (client) => {
        await client.query('CREATE DATABASE keep_me');
        await client.query("CREATE ROLE no_createdb LOGIN PASSWORD 'pw-no-createdb'");
      });
    }, 120_000);
    afterAll(async () => {
      await base?.stop();
    });

    it('设置了就用它：每次新建随机名字的库，结束时只删自己建的', async () => {
      const external = await startPostgres({ env: cleanEnv({ TEST_DATABASE_URL: base.url }) });
      expect(external.source).toBe('env');
      const own = new URL(external.url).pathname.slice(1);
      expect(own).toMatch(/^mll_test_[0-9a-f]{12}$/);
      const extra = await external.createDatabase();
      // 留一个没关的连接：删库时用 WITH (FORCE)，不会卡住
      const open = new Client({ connectionString: extra.url });
      await open.connect();
      open.on('error', () => {});
      expect(await databaseNames(base.url)).toEqual(expect.arrayContaining([own, extra.name]));

      await external.stop();
      const names = await databaseNames(base.url);
      expect(names).not.toContain(own);
      expect(names).not.toContain(extra.name);
      expect(names).toEqual(expect.arrayContaining(['keep_me', 'postgres']));
      await open.end().catch(() => {});
    }, 120_000);

    it('两个判题同时用同一个地址，各自的库互不影响', async () => {
      const env = cleanEnv({ TEST_DATABASE_URL: base.url });
      const [a, b] = await Promise.all([startPostgres({ env }), startPostgres({ env })]);
      try {
        expect(a.url).not.toBe(b.url);
        await withClient(a.url, (client) => client.query('CREATE TABLE t (n int)'));
        await withClient(b.url, (client) => client.query('CREATE TABLE t (n int)'));
      } finally {
        await Promise.all([a.stop(), b.stop()]);
      }
    }, 120_000);

    it('地址连不上时直接报错，写明是环境变量的问题，不悄悄换成别的来源', async () => {
      const error = await startPostgres({
        env: cleanEnv({ TEST_DATABASE_URL: 'postgres://postgres:secret@127.0.0.1:1/postgres' }),
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ServiceUnavailableError);
      const message = (error as Error).message;
      expect(message).toContain('环境变量 TEST_DATABASE_URL 设置了，但用不了');
      expect(message).toContain('连不上');
      // 密码不出现在报错里
      expect(message).not.toContain('secret');
    }, 120_000);

    it('用户没有建库权限时说明需要 CREATEDB', async () => {
      const url = new URL(base.url);
      url.username = 'no_createdb';
      url.password = 'pw-no-createdb';
      const error = await startPostgres({
        env: cleanEnv({ TEST_DATABASE_URL: url.toString() }),
      }).catch((caught: unknown) => caught);
      expect((error as Error).message).toContain('需要 CREATEDB');
      expect(await leftovers()).toEqual([]);
    }, 120_000);

    /** base 上本工具建的库：每条用例结束后都应当没有 */
    async function leftovers(): Promise<string[]> {
      return (await databaseNames(base.url)).filter((name) => name.startsWith('mll_test_'));
    }

    it('new URL 解析不了、pg 能连的写法（主机写在查询参数里，套接字写法同理）照样能用，不留库', async () => {
      const parsed = new URL(base.url);
      const odd = `postgres://postgres:${parsed.password}@/postgres?host=127.0.0.1&port=${parsed.port}`;
      const external = await startPostgres({ env: cleanEnv({ TEST_DATABASE_URL: odd }) });
      try {
        expect(external.url).toMatch(
          /^postgres:\/\/postgres:[^@]+@\/mll_test_[0-9a-f]{12}\?host=127\.0\.0\.1&port=\d+$/,
        );
        const extra = await external.createDatabase();
        expect(
          await withClient(
            extra.url,
            async (client) =>
              (await client.query<{ d: string }>('SELECT current_database() AS d')).rows[0],
          ),
        ).toEqual({ d: extra.name });
      } finally {
        await external.stop();
      }
      expect(await leftovers()).toEqual([]);
    }, 120_000);

    it('不支持的写法在建库之前就说明要改成什么，不留库', async () => {
      const error = await startPostgres({
        env: cleanEnv({ TEST_DATABASE_URL: 'socket:/var/run/postgresql?db=postgres' }),
      }).then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
      expect(error?.message).toContain('写法不支持');
      expect(error?.message).toContain('postgres://用户@/postgres?host=/var/run/postgresql');
      expect(await leftovers()).toEqual([]);
    }, 120_000);

    it('建库失败但不是权限问题时，报出错误码，不说缺 CREATEDB', async () => {
      // 有连接连着模板库 template1 时 CREATE DATABASE 失败（55006）
      const holder = new Client({
        connectionString: base.url.replace(/\/postgres$/, '/template1'),
      });
      await holder.connect();
      try {
        const error = await startPostgres({
          env: cleanEnv({ TEST_DATABASE_URL: base.url }),
        }).then(
          () => undefined,
          (caught: unknown) => caught as Error,
        );
        expect(error?.message).toContain('错误码 55006');
        expect(error?.message).not.toContain('CREATEDB');
      } finally {
        await holder.end();
      }
      expect(await leftovers()).toEqual([]);
    }, 120_000);
  });
});
