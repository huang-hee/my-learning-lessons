import { randomBytes } from 'node:crypto';
import { mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { stopContainer } from './docker.ts';
import { PortTakenError } from '../ports/index.ts';
import {
  delay,
  NotOurInstance,
  PORT_TAKEN,
  spawnServer,
  startContainer,
  throwIfAborted,
  waitReady,
  withPortRetry,
  type RunningService,
  type ServerProcess,
  type StartContext,
} from './instance.ts';
import {
  BLOCKED_MESSAGE,
  describeFull,
  isAbandoned,
  releaseIpc,
  sharedMemoryFailure,
  sharedMemoryState,
  sharedMemoryUsage,
  type SharedMemoryState,
  type SharedMemoryUsage,
} from './ipc.ts';
import { claimTempDir, reclaimLeftovers, removeDir } from './leftovers.ts';
import type { LocalInstall } from './locate.ts';
import { POSTGRES, redactUrl, SharedMemoryError, tooOldMessage } from './shared.ts';

/**
 * PostgreSQL 的三种来源。共同点：url 指向一个只给本次用的库；createDatabase 再建新的库。
 * - 外部地址：在它上面建随机名字的库，结束时只删自己建的库。
 * - 本机程序：initdb 到临时目录，随机密码，只监听 127.0.0.1 的空闲端口、不开 Unix 套接字，结束时停掉并删目录。
 * - Docker：官方镜像的临时容器，随机密码，结束时删除。
 */

/** 本次建的库都以它开头，出问题时方便认出来 */
export const DATABASE_PREFIX = 'mll_test_';
/** server_version_num 形式的下限：16 → 160000 */
const MIN_VERSION_NUM = Number(POSTGRES.minVersion) * 10_000;

export function lastLines(text: string, count = 8): string {
  return text.trim().split('\n').slice(-count).join('\n');
}

export function randomPassword(): string {
  return randomBytes(18).toString('hex');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

interface ConnectionTarget {
  host: string;
  port: number;
  user: string;
  password: string | null;
  database: string;
}

/** 用 pg 自己的规则解析连接地址（不连接），学习者和判题用的也是 pg */
function parseTarget(url: string): ConnectionTarget {
  const client = new Client({ connectionString: url }) as unknown as ConnectionTarget;
  return {
    host: client.host,
    port: client.port,
    user: client.user,
    password: client.password,
    database: client.database,
  };
}

const URL_FORMS =
  '写成 postgres://用户:密码@主机:端口/postgres；用 Unix 套接字时写成 postgres://用户@/postgres?host=/var/run/postgresql';

/**
 * 生成指向另一个库的地址：只替换路径里的库名，主机、端口、查询参数（含套接字写法的 host）原样保留，
 * 不经过 new URL（它解析不了 postgres://me@/mydb?host=/var/run/postgresql 这类 pg 认的写法）。
 * 换完用 pg 的解析核对只有库名变了；做不到时抛错，说明要改成什么写法。在建库之前调用。
 */
export function databaseUrl(base: string, name: string): string {
  const match = /^(postgres(?:ql)?:\/\/[^/?#]*)(\/[^?#]*)?([?#].*)?$/i.exec(base);
  if (match === null) {
    throw new Error(`地址 ${redactUrl(base)} 的写法不支持：${URL_FORMS}`);
  }
  const target = `${match[1]}/${encodeURIComponent(name)}${match[3] ?? ''}`;
  let before: ConnectionTarget;
  let after: ConnectionTarget;
  try {
    before = parseTarget(base);
    after = parseTarget(target);
  } catch (error) {
    throw new Error(`地址 ${redactUrl(base)} 解析不了（${errorText(error)}）：${URL_FORMS}`, {
      cause: error,
    });
  }
  const same = (['host', 'port', 'user', 'password'] as const).every(
    (key) => before[key] === after[key],
  );
  if (!same || after.database !== name) {
    throw new Error(
      `地址 ${redactUrl(base)} 里有别的地方指定了库名或连接参数，换不了库：${URL_FORMS}，库名只写在路径里`,
    );
  }
  return target;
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

/** 连上并取版本号：version 如 18.6，versionNum 如 180006（比较用它） */
export async function postgresVersion(
  url: string,
): Promise<{ version: string; versionNum: number; dataDirectory?: string }> {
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
  /** 建库、删库之前核对连上的确实是自己起的实例；外部地址没有这一步 */
  private readonly verify: ((client: Client) => Promise<void>) | undefined;

  constructor(adminUrl: string, verify?: (client: Client) => Promise<void>) {
    this.adminUrl = adminUrl;
    this.verify = verify;
  }

  /**
   * 先确定好新库的地址再建库；建库之后任何一步失败都把库删掉再报错，不留下库。
   * 报错按错误码区分：只有 42501（权限不足）才说缺 CREATEDB。
   */
  async create(): Promise<{ name: string; url: string }> {
    const name = `${DATABASE_PREFIX}${randomBytes(6).toString('hex')}`;
    const url = databaseUrl(this.adminUrl, name);
    await withClient(this.adminUrl, async (client) => {
      await this.verify?.(client);
      try {
        await client.query(`CREATE DATABASE ${quoteIdent(name)}`);
      } catch (error) {
        const code = (error as { code?: string }).code;
        throw new Error(
          code === '42501'
            ? `用户没有建库权限，需要 CREATEDB：${errorText(error)}`
            : `建库没有成功（错误码 ${code ?? '无'}）：${errorText(error)}`,
          { cause: error },
        );
      }
    });
    this.created.add(name);
    try {
      const current = await withClient(
        url,
        async (client) =>
          (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name,
      );
      if (current !== name) throw new Error(`连上的是 ${current ?? '未知'} 库，不是新建的 ${name}`);
    } catch (error) {
      await this.drop(name).catch(() => {});
      throw new Error(`新建的库 ${name} 连不上，已经删掉：${errorText(error)}`, { cause: error });
    }
    return { name, url };
  }

  async drop(name: string): Promise<void> {
    if (!this.created.has(name)) throw new Error(`不是本次建的库，不删：${name}`);
    await withClient(this.adminUrl, async (client) => {
      await this.verify?.(client);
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
        process.stderr.write(`没能删除库 ${name}：${errorText(error)}\n`);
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
  // 写法不支持时，连接和建库之前就说明
  databaseUrl(url, `${DATABASE_PREFIX}check`);
  let info;
  try {
    info = await postgresVersion(url);
  } catch (error) {
    throw new Error(`连不上 ${redactUrl(url)}：${errorText(error)}`, { cause: error });
  }
  if (info.versionNum < MIN_VERSION_NUM) throw new Error(tooOldMessage(POSTGRES, info.version));
  const databases = new Databases(url);
  let own;
  try {
    own = await databases.create();
  } catch (error) {
    throw new Error(`${redactUrl(url)} 上${errorText(error)}`, { cause: error });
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

/** 读当前连接的数据目录，核对是不是自己起的实例 */
async function dataDirectory(client: Client): Promise<string> {
  const row = (
    await client.query<{ dir: string }>("SELECT current_setting('data_directory') AS dir")
  ).rows[0];
  return row?.dir ?? '';
}

function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

/** initdb 或 postgres 因为段、信号量刚好用完而起不来 */
class SharedMemoryFull extends Error {}

/** 段用完时隔多久再看一次 */
const FULL_RETRY_MS = 500;

/**
 * 等到有空闲的共享内存段。段被正在运行的程序占着时排队等它们结束，最多等到 deadline；
 * 全是残留（等不来）、或在沙盒里不允许用时马上报错。
 */
export async function waitForSharedMemory(
  ctx: Pick<StartContext, 'signal' | 'note'>,
  deadline: number,
  system: { state(): SharedMemoryState; usage(): SharedMemoryUsage | undefined } = {
    state: sharedMemoryState,
    usage: sharedMemoryUsage,
  },
): Promise<void> {
  for (let waiting = false; ; waiting = true) {
    throwIfAborted(ctx.signal);
    const state = system.state();
    if (state === 'ok') return;
    if (state === 'blocked') throw new SharedMemoryError(BLOCKED_MESSAGE);
    const usage = system.usage();
    const inUse = usage === undefined || !usage.segments.every(isAbandoned);
    if (!inUse || Date.now() >= deadline) throw new SharedMemoryError(describeFull(usage));
    if (!waiting) {
      ctx.note('系统的 System V 共享内存段暂时用完了，等正在运行的 PostgreSQL 实例结束……');
    }
    await delay(FULL_RETRY_MS);
  }
}

export async function startLocalPostgres(
  install: LocalInstall,
  ctx: StartContext,
): Promise<RunningService> {
  await reclaimLeftovers();
  const deadline = Date.now() + ctx.startupTimeoutMs;
  for (;;) {
    await waitForSharedMemory(ctx, deadline);
    try {
      return await launchLocalPostgres(install, ctx);
    } catch (error) {
      // 刚看完还有空闲，启动时又被别的程序占满：回去接着等
      if (!(error instanceof SharedMemoryFull)) throw error;
      if (Date.now() >= deadline) throw new SharedMemoryError(describeFull(sharedMemoryUsage()));
    }
  }
}

/** 起不来的原因是共享内存时换成对应的错误，其余照原样报出输出的最后几行 */
function startFailure(what: string, output: string, cause?: unknown): Error {
  const state = sharedMemoryFailure(output);
  if (state === 'full') return new SharedMemoryFull();
  if (state === 'blocked') return new SharedMemoryError(BLOCKED_MESSAGE);
  return new Error(`${what}：${lastLines(output)}`, { cause });
}

async function launchLocalPostgres(
  install: LocalInstall,
  ctx: StartContext,
): Promise<RunningService> {
  const { root, record } = claimTempDir('postgres');
  const dataDir = join(root, 'data');
  // initdb 接受已经存在的空目录。自己先建好，才能在它建共享内存之前登记下键：PostgreSQL 用数据目录的 inode 当键
  mkdirSync(dataDir, { mode: 0o700 });
  const ipcKey = Number(statSync(dataDir, { bigint: true }).ino & 0xffff_ffffn);
  record({ ipcKey });

  /** 进程都退出之后，核对共享内存确实没有了再删目录；没清干净时留着登记，由下一次启动收回 */
  const cleanUp = async () => {
    if (await releaseIpc(ipcKey)) removeDir(root);
  };
  // macOS 上 PostgreSQL 18 在没有设置 LC_ALL 的环境里启动会失败（postmaster became multithreaded during startup）；
  // 统一用 C 区域：排序结果在各系统上一致，报错信息是英文原文，方便对照文档
  const env = { ...ctx.env, LC_ALL: 'C', LANG: 'C' };
  const spawnRecorded = (program: string, args: readonly string[]): ServerProcess => {
    const server = spawnServer(install.programs[program]!, args, env);
    if (server.child.pid !== undefined) record({ server: server.child.pid });
    return server;
  };
  // 随机密码：同一台机器上的其他用户也连得到 127.0.0.1。密码经由只有自己能读的文件交给 initdb，不出现在命令行参数里
  const password = randomPassword();
  const passwordFile = join(root, 'password');
  writeFileSync(passwordFile, `${password}\n`, { mode: 0o600 });
  try {
    const initdb = spawnRecorded('initdb', [
      '-D',
      dataDir,
      '-U',
      'postgres',
      '-A',
      'scram-sha-256',
      `--pwfile=${passwordFile}`,
      '-E',
      'UTF8',
      '--locale=C',
      '--no-sync',
      '--no-instructions',
      // 并行查询用的动态共享内存放在数据目录的文件里，随目录一起删；
      // 默认的 posix 方式在进程被强制结束后会留在系统里，而且没有命令能列出来
      ...(process.platform === 'win32' ? [] : ['-c', 'dynamic_shared_memory_type=mmap']),
    ]);
    // 它运行的单用户 postgres 也占着共享内存：请它自己结束，等久一点，不急着强制结束
    const abortInit = () =>
      void initdb.stop([
        ['SIGINT', 5000],
        ['SIGTERM', 5000],
      ]);
    ctx.signal.addEventListener('abort', abortInit, { once: true });
    const initResult = await initdb.exited;
    ctx.signal.removeEventListener('abort', abortInit);
    rmSync(passwordFile, { force: true });
    throwIfAborted(ctx.signal);
    if (initdb.child.exitCode !== 0) {
      throw startFailure(`initdb 没有成功（${initResult}）`, initdb.output());
    }

    const { server, adminUrl, version } = await withPortRetry(async (port) => {
      const server = spawnRecorded('postgres', [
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
      ]);
      const adminUrl = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
      try {
        const version = await waitReady(
          () =>
            withClient(adminUrl, async (client) => {
              // 端口在查到和监听之间被别的实例占了时，连上的不是自己的（一般密码就对不上，这里再核对数据目录）
              if (!sameDir(await dataDirectory(client), dataDir)) {
                throw new NotOurInstance(`端口 ${port} 上不是这次起的 PostgreSQL`);
              }
              const row = (
                await client.query<{ v: string }>("SELECT current_setting('server_version') AS v")
              ).rows[0]!;
              return row.v.split(' ')[0] ?? row.v;
            }),
          {
            timeoutMs: ctx.startupTimeoutMs,
            died: server.exited,
            what: 'PostgreSQL',
            signal: ctx.signal,
          },
        );
        return { server, adminUrl, version };
      } catch (error) {
        // 不直接 SIGKILL：先快速关闭、再立即关闭，免得留下共享内存
        await server.stop([
          ['SIGINT', 5000],
          ['SIGQUIT', 3000],
        ]);
        if (error instanceof NotOurInstance || PORT_TAKEN.test(server.output())) {
          throw new PortTakenError(server.output());
        }
        if (ctx.signal.aborted) throw error;
        throw startFailure(errorText(error), server.output(), error);
      }
    });

    const databases = new Databases(adminUrl, async (client) => {
      if (!sameDir(await dataDirectory(client), dataDir)) {
        throw new Error('连上的不是这次起的 PostgreSQL，不建库也不删库');
      }
    });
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
          // 等一会儿还有连接（忘了关连接池）就「快速关闭」（SIGINT），再不行「立即关闭」（SIGQUIT）
          await server.stop([
            ['SIGTERM', 1500],
            ['SIGINT', 5000],
            ['SIGQUIT', 3000],
          ]);
          await cleanUp();
        })()),
    };
  } catch (error) {
    await cleanUp();
    throw error;
  }
}

export async function startDockerPostgres(ctx: StartContext): Promise<RunningService> {
  const password = randomPassword();
  const { container, version } = await startContainer(
    POSTGRES,
    ctx,
    {
      // 设了 POSTGRES_PASSWORD 时镜像用 scram-sha-256 认证 TCP 连接
      containerEnv: {
        POSTGRES_PASSWORD: password,
        POSTGRES_INITDB_ARGS: '--locale=C --encoding=UTF8',
      },
      command: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
    },
    async (port) =>
      (await postgresVersion(`postgres://postgres:${password}@127.0.0.1:${port}/postgres`)).version,
  );
  const adminUrl = `postgres://postgres:${password}@127.0.0.1:${container.hostPort}/postgres`;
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

export { MIN_VERSION_NUM };
