import { randomBytes } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient, type RedisClientType } from 'redis';
import { stopContainer } from './docker.ts';
import { PortTakenError } from '../ports/index.ts';
import {
  delay,
  NotOurInstance,
  PORT_TAKEN,
  spawnServer,
  startContainer,
  waitReady,
  withPortRetry,
  type RunningService,
  type StartContext,
} from './instance.ts';
import { claimTempDir, reclaimLeftovers, removeDir } from './leftovers.ts';
import type { LocalInstall } from './locate.ts';
import { lastLines, randomPassword } from './postgres.ts';
import { compareVersions, REDIS, redactUrl, tooOldMessage } from './shared.ts';

/**
 * Redis 的三种来源。本机程序和 Docker 都是只给本次用、带随机密码的实例，天然互不影响。
 * 外部地址做不到这一点，改为占用一个空的、没有别人连着的编号库（见 useRedisUrl）。
 */

/** 判题工具自己的连接都用这个名字前缀（CLIENT SETNAME），靠它和别的程序的连接区分开 */
export const LEASE_PREFIX = 'mll-lesson-kit:';
/** 给一个编号库做判断时临时加的锁，判断完就删；带过期时间，判题中途被强制结束也会自己消失 */
export const ALLOCATING_KEY = 'mll-lesson-kit:allocating';
/** 收尾时等别的连接自己断开的最长时间（判题刚关掉的连接可能还没断完） */
const SETTLE_MS = 1500;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function connect(url: string, name?: string): Promise<RedisClientType> {
  const client: RedisClientType = createClient({
    url,
    ...(name === undefined ? {} : { name }),
    // 连不上就报错，不在后台无限重连
    socket: { connectTimeout: 5000, reconnectStrategy: false },
  });
  // 连接断开时 node-redis 会发 error 事件，没人监听会让进程崩掉
  client.on('error', () => {});
  return client.connect();
}

function infoField(info: string, field: string): string | undefined {
  return new RegExp(`^${field}:(\\S+)`, 'm').exec(info)?.[1];
}

export async function redisVersion(url: string): Promise<string> {
  const client = await connect(url);
  try {
    const version = infoField(String(await client.info('server')), 'redis_version');
    if (version === undefined) throw new Error('INFO server 的结果里没有 redis_version');
    return version;
  } finally {
    client.destroy();
  }
}

function withDatabase(url: string, db: number): string {
  const parsed = new URL(url);
  parsed.pathname = `/${db}`;
  return parsed.toString();
}

interface DbClients {
  /** 别的判题占着这个库 */
  owners: number;
  /** 不是判题工具的连接：学习者自己的程序、判题和被测代码自己开的连接 */
  foreign: { addr: string; name: string }[];
}

async function clientsOn(lease: RedisClientType, db: number): Promise<DbClients> {
  const list = (await lease.clientList()).filter((client) => Number(client.db) === db);
  return {
    owners: list.filter((client) => client.name.startsWith(`${LEASE_PREFIX}owner:`)).length,
    foreign: list
      .filter((client) => !client.name.startsWith(LEASE_PREFIX))
      .map((client) => ({ addr: client.addr, name: client.name })),
  };
}

/** 等别的连接自己断开，最多 SETTLE_MS；返回还连着的 */
async function settledForeign(lease: RedisClientType, db: number): Promise<DbClients['foreign']> {
  const deadline = Date.now() + SETTLE_MS;
  for (;;) {
    const { foreign } = await clientsOn(lease, db);
    if (foreign.length === 0 || Date.now() >= deadline) return foreign;
    await delay(100);
  }
}

/**
 * 外部地址：多个判题、学习者自己的程序可能同时用同一个 Redis，键名又由学习者的代码决定，没法靠前缀隔开，
 * 所以每次占一个空的、没有别人连着的编号库（1 号起；0 号库通常放着使用者自己的数据，不用）。对每个库依次：
 * 1. 用名字为 LEASE_PREFIX + pending: 的连接 SELECT 这个库；
 * 2. 只读地看：CLIENT LIST 里这个库上有别的判题的 owner 连接、或有任何不是判题工具的连接（学习者自己的程序），
 *    或 DBSIZE 不为 0（可能是使用者自己的数据，也可能是被强制结束的判题留下的），都不碰；
 * 3. 都没有才 SET ALLOCATING_KEY NX PX 抢判断权（抢不到说明别的判题正在判断这个库，换下一个），
 *    拿到锁后再按第 2 步核对一遍（库里只能有这把锁），然后把连接改名为 owner:，再删锁。
 * 不能只比较 CLIENT ID：编号在连上时就分配了，名字和库要等握手完成才出现在 CLIENT LIST 里。
 * 占用靠这条连接维持：看护进程退出、连接断开，占用自然解除。
 * 收尾时先等别的连接断开；还有不是判题工具的连接时不清空（可能是学习者自己的程序连上来写了数据），说明留下了什么。
 * 发布订阅的频道、FLUSHALL、CONFIG SET、脚本缓存是整个 Redis 共用的，编号库隔不开，判题里不要依赖它们互不影响。
 */
export async function useRedisUrl(url: string): Promise<RunningService> {
  let version;
  try {
    version = await redisVersion(url);
  } catch (error) {
    throw new Error(`连不上 ${redactUrl(url)}：${errorText(error)}`, { cause: error });
  }
  if (compareVersions(version, REDIS.minVersion) < 0)
    throw new Error(tooOldMessage(REDIS, version));

  let databases = 16;
  const probe = await connect(url);
  try {
    const value = Number((await probe.configGet('databases'))['databases']);
    if (Number.isInteger(value) && value > 0) databases = value;
  } catch {
    // 不允许 CONFIG GET 时按默认的 16 个库算，SELECT 失败时自然停下
  } finally {
    probe.destroy();
  }

  const token = randomBytes(6).toString('hex');
  const busy: number[] = [];
  const inUse: number[] = [];
  const nonEmpty: number[] = [];
  for (let db = 1; db < databases; db += 1) {
    let lease: RedisClientType;
    try {
      lease = await connect(withDatabase(url, db), `${LEASE_PREFIX}pending:${token}`);
    } catch (error) {
      if (/DB index is out of range|invalid DB index|SELECT is not allowed/i.test(String(error)))
        break;
      throw new Error(`${redactUrl(url)} 选不了 ${db} 号库：${errorText(error)}`, { cause: error });
    }
    let claimed = false;
    try {
      const check = async (expectedKeys: number): Promise<boolean> => {
        const { owners, foreign } = await clientsOn(lease, db);
        if (owners > 0) {
          busy.push(db);
          return false;
        }
        if (foreign.length > 0) {
          inUse.push(db);
          return false;
        }
        if ((await lease.dbSize()) > expectedKeys) {
          nonEmpty.push(db);
          return false;
        }
        return true;
      };
      if (await check(0)) {
        const locked = await lease.set(ALLOCATING_KEY, token, {
          condition: 'NX',
          expiration: { type: 'PX', value: 10_000 },
        });
        if (locked !== 'OK') {
          busy.push(db);
        } else {
          try {
            if (await check(1)) {
              await lease.clientSetName(`${LEASE_PREFIX}owner:${token}`);
              claimed = true;
            }
          } finally {
            // 只删自己的锁：判断超过 10 秒时锁可能已经过期、被别人拿到
            await lease.eval(
              "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
              { keys: [ALLOCATING_KEY], arguments: [token] },
            );
          }
        }
      }
    } catch (error) {
      lease.destroy();
      throw new Error(
        `${redactUrl(url)} 上没法确认 ${db} 号库有没有别人在用（需要允许 DBSIZE、SET、EVAL、CLIENT LIST、CLIENT SETNAME）：${errorText(error)}`,
        { cause: error },
      );
    }
    if (!claimed) {
      lease.destroy();
      continue;
    }
    return externalDatabase(url, db, version, lease);
  }
  const parts = [
    busy.length > 0 ? `${busy.join('、')} 号库正被其他判题占用` : '',
    inUse.length > 0 ? `${inUse.join('、')} 号库有别的程序连着` : '',
    nonEmpty.length > 0
      ? `${nonEmpty.join('、')} 号库里有数据（可能是你自己的数据，也可能是被强制结束的判题留下的；确认没用后可以用 redis-cli -n <编号> FLUSHDB 清空）`
      : '',
  ].filter((part) => part !== '');
  throw new Error(`${redactUrl(url)} 没有空闲的编号库：${parts.join('；') || '只有 0 号库'}`);
}

function externalDatabase(
  url: string,
  db: number,
  version: string,
  lease: RedisClientType,
): RunningService {
  let closed: Promise<void> | undefined;
  const died = new Promise<string>((resolve) => {
    lease.once('end', () => {
      if (closed === undefined) resolve(`和 ${redactUrl(url)} 的连接断开了`);
    });
  });
  return {
    url: withDatabase(url, db),
    source: 'env',
    version,
    detail: `${redactUrl(url)}，${db} 号库`,
    died,
    async handle(op) {
      if (op !== 'flush') throw new Error(`不认识的请求：${op}`);
      // 判题进行中，判题和被测代码自己的连接本来就连着这个库，没法和别的程序区分，这里不按连接拦；
      // 占库时已经确认没有别的程序连着，收尾时再确认一次
      await lease.flushDb();
      return {};
    },
    close: () =>
      (closed ??= (async () => {
        try {
          const foreign = await settledForeign(lease, db);
          if (foreign.length > 0) {
            const keys = await lease.dbSize();
            const who = foreign
              .map((client) =>
                client.name === '' ? client.addr : `${client.addr}（${client.name}）`,
              )
              .join('、');
            process.stderr.write(
              `${redactUrl(url)} 的 ${db} 号库上还有 ${foreign.length} 个不是判题工具的连接（${who}），` +
                `可能是你自己的程序，为了不清掉它的数据，没有清空这个库：留下了 ${keys} 个键。` +
                `确认都是判题留下的之后，用 redis-cli -n ${db} FLUSHDB 清空。\n`,
            );
          } else {
            await lease.flushDb();
          }
        } catch (error) {
          process.stderr.write(`没能清空 ${db} 号库：${errorText(error)}\n`);
        }
        lease.destroy();
      })()),
  };
}

function privateInstance(
  url: string,
  extra: Pick<RunningService, 'source' | 'version' | 'detail' | 'died'>,
  verify: (client: RedisClientType) => Promise<void>,
  stop: () => Promise<void>,
): RunningService {
  let closed: Promise<void> | undefined;
  return {
    url,
    ...extra,
    async handle(op) {
      if (op !== 'flush') throw new Error(`不认识的请求：${op}`);
      const client = await connect(url);
      try {
        await verify(client);
        await client.flushAll();
      } finally {
        client.destroy();
      }
      return {};
    },
    close: () => (closed ??= stop()),
  };
}

function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

export async function startLocalRedis(
  install: LocalInstall,
  ctx: StartContext,
): Promise<RunningService> {
  await reclaimLeftovers();
  const { root, record } = claimTempDir('redis');
  // 随机密码：同一台机器上的其他用户也连得到 127.0.0.1。写进只有自己能读的配置文件，不出现在命令行参数里
  const password = randomPassword();
  try {
    const { server, url, version, runId } = await withPortRetry(async (port) => {
      const config = join(root, 'redis.conf');
      writeFileSync(
        config,
        [
          `port ${port}`,
          'bind 127.0.0.1',
          'protected-mode yes',
          `requirepass ${password}`,
          // 不落盘：临时实例的数据用完就扔
          'save ""',
          'appendonly no',
          `dir "${root.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`,
          'daemonize no',
          'loglevel warning',
          '',
        ].join('\n'),
        { mode: 0o600 },
      );
      const server = spawnServer(install.programs['redis-server']!, [config], ctx.env);
      if (server.child.pid !== undefined) record({ server: server.child.pid });
      const url = `redis://:${password}@127.0.0.1:${port}`;
      try {
        const ready = await waitReady(
          async () => {
            const client = await connect(url);
            try {
              const dir = (await client.configGet('dir'))['dir'] ?? '';
              if (!sameDir(dir, root))
                throw new NotOurInstance(`端口 ${port} 上不是这次起的 Redis`);
              const info = String(await client.info('server'));
              return {
                version: infoField(info, 'redis_version') ?? '',
                runId: infoField(info, 'run_id') ?? '',
              };
            } finally {
              client.destroy();
            }
          },
          {
            timeoutMs: ctx.startupTimeoutMs,
            died: server.exited,
            what: 'Redis',
            signal: ctx.signal,
          },
        );
        return { server, url, ...ready };
      } catch (error) {
        await server.stop([['SIGTERM', 5000]]);
        if (error instanceof NotOurInstance || PORT_TAKEN.test(server.output())) {
          throw new PortTakenError(server.output());
        }
        if (ctx.signal.aborted) throw error;
        throw new Error(`${errorText(error)}：${lastLines(server.output())}`, { cause: error });
      }
    });
    return privateInstance(
      url,
      {
        source: 'local',
        version,
        detail: install.dir,
        died: server.exited.then(
          (reason) => `Redis 意外退出（${reason}）：${lastLines(server.output())}`,
        ),
      },
      async (client) => {
        // 清空之前核对连上的还是自己起的实例
        if (infoField(String(await client.info('server')), 'run_id') !== runId) {
          throw new Error('连上的不是这次起的 Redis，不清空');
        }
      },
      async () => {
        await server.stop([['SIGTERM', 5000]]);
        removeDir(root);
      },
    );
  } catch (error) {
    removeDir(root);
    throw error;
  }
}

export async function startDockerRedis(ctx: StartContext): Promise<RunningService> {
  const password = randomPassword();
  const { container, version } = await startContainer(
    REDIS,
    ctx,
    {
      // 密码经由 --env-file 进容器，再由 shell 内置的 printf 写进配置文件，不出现在任何进程的命令行参数里
      containerEnv: { REDIS_PASSWORD: password },
      entrypoint: 'sh',
      command: [
        '-c',
        'printf "requirepass %s\\n" "$REDIS_PASSWORD" > /tmp/redis.conf && exec docker-entrypoint.sh redis-server /tmp/redis.conf --save "" --appendonly no',
      ],
    },
    (port) => redisVersion(`redis://:${password}@127.0.0.1:${port}`),
  );
  const url = `redis://:${password}@127.0.0.1:${container.hostPort}`;
  return privateInstance(
    url,
    { source: 'docker', version, detail: `${REDIS.dockerImage}，容器 ${container.name}` },
    async () => {},
    () => stopContainer(container.name, ctx.env, 'TERM', 1000),
  );
}
