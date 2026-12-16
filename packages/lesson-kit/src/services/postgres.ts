import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Client } from 'pg';
import { stopContainer } from './docker.ts';
import {
  delay,
  makeTempDir,
  PORT_TAKEN,
  PortTakenError,
  removeDir,
  spawnServer,
  startContainer,
  waitReady,
  withPortRetry,
  type RunningService,
  type StartContext,
} from './instance.ts';
import type { LocalInstall } from './locate.ts';
import { compareVersions, POSTGRES, redactUrl, tooOldMessage } from './shared.ts';

/**
 * PostgreSQL 的三种来源。共同点：url 指向一个只给本次用的库；createDatabase 再建新的库。
 * - 外部地址：在它上面建随机名字的库，结束时只删自己建的库。
 * - 本机程序：initdb 到临时目录，只监听 127.0.0.1 的空闲端口、不开 Unix 套接字，结束时停掉并删目录。
 * - Docker：官方镜像的临时容器，结束时删除。
 */

/** 本次建的库都以它开头，出问题时方便认出来 */
export const DATABASE_PREFIX = 'mll_test_';

function databaseUrl(base: string, name: string): string {
  const url = new URL(base);
  url.pathname = `/${name}`;
  return url.toString();
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  // 连接被服务端断开时 pg 会发 error 事件，没人监听会让进程崩掉
  client.on('error', () => {});
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end().catch(() => {});
  }
}

/** 连上并取版本号，如 18.6 */
export async function postgresVersion(
  url: string,
): Promise<{ version: string; versionNum: number }> {
  return withClient(url, async (client) => {
    const result = await client.query<{ server_version: string; server_version_num: string }>(
      "SELECT current_setting('server_version') AS server_version, current_setting('server_version_num') AS server_version_num",
    );
    const row = result.rows[0]!;
    return {
      version: row.server_version.split(' ')[0] ?? row.server_version,
      versionNum: Number(row.server_version_num),
    };
  });
}

/** 在 adminUrl 指向的服务上建、删库；记着建过哪些，收尾时删掉还在的 */
class Databases {
  readonly created = new Set<string>();
  private readonly adminUrl: string;

  constructor(adminUrl: string) {
    this.adminUrl = adminUrl;
  }

  async create(): Promise<{ name: string; url: string }> {
    const name = `${DATABASE_PREFIX}${randomBytes(6).toString('hex')}`;
    await withClient(this.adminUrl, (client) =>
      client.query(`CREATE DATABASE ${quoteIdent(name)}`),
    );
    this.created.add(name);
    return { name, url: databaseUrl(this.adminUrl, name) };
  }

  async drop(name: string): Promise<void> {
    if (!this.created.has(name)) throw new Error(`不是本次建的库，不删：${name}`);
    await withClient(this.adminUrl, async (client) => {
      // 先不带 FORCE 删，给刚关掉的连接一点时间断开（同本机实例的智能关闭）；
      // 还有连接（55006）时再用 WITH (FORCE)（PostgreSQL 13 起）断开它们，判题里忘了关连接池不会让收尾卡住
      const deadline = Date.now() + 1500;
      for (;;) {
        try {
          await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)}`);
          return;
        } catch (error) {
          if ((error as { code?: string }).code !== '55006') throw error;
          if (Date.now() > deadline) break;
          await delay(100);
        }
      }
      await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
    });
    this.created.delete(name);
  }

  async dropAll(): Promise<void> {
    for (const name of [...this.created]) {
      try {
        await this.drop(name);
      } catch (error) {
        process.stderr.write(
          `没能删除库 ${name}：${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
    }
  }

  async handle(op: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (op === 'createDatabase') return this.create();
    if (op === 'dropDatabase') {
      await this.drop(String(args['name']));
      return {};
    }
    throw new Error(`不认识的请求：${op}`);
  }
}

export async function usePostgresUrl(url: string): Promise<RunningService> {
  let info;
  try {
    info = await postgresVersion(url);
  } catch (error) {
    throw new Error(
      `连不上 ${redactUrl(url)}：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (compareVersions(info.version, POSTGRES.minVersion) < 0) {
    throw new Error(tooOldMessage(POSTGRES, info.version));
  }
  const databases = new Databases(url);
  let own;
  try {
    own = await databases.create();
  } catch (error) {
    throw new Error(
      `${redactUrl(url)} 上建不了库（这个用户需要 CREATEDB 权限）：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  let closed: Promise<void> | undefined;
  return {
    url: own.url,
    source: 'env',
    version: info.version,
    detail: redactUrl(url),
    handle: (op, args) => databases.handle(op, args),
    close: () => (closed ??= databases.dropAll()),
  };
}

export async function startLocalPostgres(
  install: LocalInstall,
  ctx: StartContext,
): Promise<RunningService> {
  const root = makeTempDir('mll-postgres-');
  const dataDir = join(root, 'data');
  // macOS 上 PostgreSQL 18 在没有设置 LC_ALL 的环境里启动会失败（postmaster became multithreaded during startup）；
  // 统一用 C 区域：排序结果在各系统上一致，报错信息是英文原文，方便对照文档
  const env = { ...ctx.env, LC_ALL: 'C', LANG: 'C' };
  try {
    const initdb = spawnServer(
      install.programs['initdb']!,
      [
        '-D',
        dataDir,
        '-U',
        'postgres',
        '-A',
        'trust',
        '-E',
        'UTF8',
        '--locale=C',
        '--no-sync',
        '--no-instructions',
      ],
      env,
    );
    const initResult = await initdb.exited;
    if (initdb.child.exitCode !== 0) {
      throw new Error(`initdb 没有成功（${initResult}）：${lastLines(initdb.output())}`);
    }

    const { server, port, version } = await withPortRetry(async (port) => {
      const server = spawnServer(
        install.programs['postgres']!,
        [
          '-D',
          dataDir,
          '-p',
          String(port),
          '-c',
          'listen_addresses=127.0.0.1',
          // 不开 Unix 套接字：不和本机已有的 PostgreSQL 抢 /tmp/.s.PGSQL.5432 这类文件
          '-c',
          'unix_socket_directories=',
          // 临时数据，断电丢了也无所谓：关掉落盘等待，判题快很多
          '-c',
          'fsync=off',
          '-c',
          'synchronous_commit=off',
          '-c',
          'full_page_writes=off',
        ],
        env,
      );
      const url = `postgres://postgres@127.0.0.1:${port}/postgres`;
      try {
        const { version } = await waitReady(() => postgresVersion(url), {
          timeoutMs: ctx.startupTimeoutMs,
          died: server.exited,
          what: 'PostgreSQL',
        });
        return { server, port, version };
      } catch (error) {
        await server.stop([]);
        if (PORT_TAKEN.test(server.output())) throw new PortTakenError(server.output());
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}：${lastLines(server.output())}`,
          { cause: error },
        );
      }
    });

    const adminUrl = `postgres://postgres@127.0.0.1:${port}/postgres`;
    const databases = new Databases(adminUrl);
    let closed: Promise<void> | undefined;
    return {
      url: adminUrl,
      source: 'local',
      version,
      detail: install.dir,
      died: server.exited.then(
        (reason) => `PostgreSQL 意外退出（${reason}）：${lastLines(server.output())}`,
      ),
      handle: (op, args) => databases.handle(op, args),
      close: () =>
        (closed ??= (async () => {
          // 先「智能关闭」（SIGTERM）：不再接受新连接，等已有连接自己断开。判题刚 end() 的连接池
          // 这时可能还没断完（pg 的 Pool.end() 不等连接真正关闭就返回），直接快速关闭会让它们收到 57P01 报错。
          // 等一会儿还有连接（忘了关连接池）就「快速关闭」（SIGINT）：断开所有连接后退出
          await server.stop([
            ['SIGTERM', 1500],
            ['SIGINT', 5000],
          ]);
          removeDir(root);
        })()),
    };
  } catch (error) {
    removeDir(root);
    throw error;
  }
}

export async function startDockerPostgres(ctx: StartContext): Promise<RunningService> {
  const { container, version } = await startContainer(
    POSTGRES,
    ctx,
    {
      containerEnv: {
        POSTGRES_HOST_AUTH_METHOD: 'trust',
        POSTGRES_INITDB_ARGS: '--locale=C --encoding=UTF8',
      },
      command: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
    },
    async (port) =>
      (await postgresVersion(`postgres://postgres@127.0.0.1:${port}/postgres`)).version,
  );
  const adminUrl = `postgres://postgres@127.0.0.1:${container.hostPort}/postgres`;
  const databases = new Databases(adminUrl);
  let closed: Promise<void> | undefined;
  return {
    url: adminUrl,
    source: 'docker',
    version,
    detail: `${POSTGRES.dockerImage}，容器 ${container.name}`,
    handle: (op, args) => databases.handle(op, args),
    close: () => (closed ??= stopContainer(container.name, ctx.env, 'TERM', 1500)),
  };
}

export function lastLines(text: string, count = 8): string {
  return text.trim().split('\n').slice(-count).join('\n');
}
