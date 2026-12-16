import { randomBytes } from 'node:crypto';
import { createClient, type RedisClientType } from 'redis';
import { removeContainer } from './docker.ts';
import {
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
import { lastLines } from './postgres.ts';
import { compareVersions, REDIS, redactUrl, tooOldMessage } from './shared.ts';

/**
 * Redis 的三种来源。本机程序和 Docker 都是只给本次用的实例，天然互不影响。
 * 外部地址做不到这一点，改为占用一个空的编号库（见 useRedisUrl）。
 */

/** 占用编号库的连接都用这个名字前缀（CLIENT SETNAME），其他判题靠它认出这个库有人在用 */
export const LEASE_PREFIX = 'mll-lesson-kit:';
/** 给一个编号库做判断时临时加的锁，判断完就删；带过期时间，判题中途被强制结束也会自己消失 */
export const ALLOCATING_KEY = 'mll-lesson-kit:allocating';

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

export async function redisVersion(url: string): Promise<string> {
  const client = await connect(url);
  try {
    const info = await client.info('server');
    const version = /redis_version:(\S+)/.exec(String(info))?.[1];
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

/**
 * 外部地址：多个判题可能同时用同一个 Redis，键名又由学习者的代码决定，没法靠前缀隔开，
 * 所以每次占一个空的编号库（1 号起；0 号库通常放着使用者自己的数据，不用）。对每个库依次：
 * 1. 用名字为 LEASE_PREFIX + pending: 的连接 SELECT 这个库；
 * 2. 在这个库里 SET ALLOCATING_KEY NX PX：同一时刻只有一个判题在给这个库做判断，抢不到就换下一个库；
 * 3. CLIENT LIST 里这个库上已经有名字为 LEASE_PREFIX + owner: 的连接，说明有人占着；
 *    库里除了这把锁还有别的键，说明有数据（可能是使用者自己的，也可能是被强制结束的判题留下的），都不碰；
 * 4. 都没有就把连接改名为 owner:，再删锁。后来的判题拿到锁时一定能看到这个 owner。
 * 不能只比较 CLIENT ID：编号在连上时就分配了，名字和库要等握手完成才出现在 CLIENT LIST 里，
 * 编号小的一方握手慢时，双方会各自认为自己赢了。
 * 占用靠这条连接维持：看护进程退出、连接断开，占用自然解除。收尾时清空这个库再断开。
 * 发布订阅的频道、FLUSHALL、CONFIG SET、脚本缓存是整个 Redis 共用的，编号库隔不开，判题里不要依赖它们互不影响。
 */
export async function useRedisUrl(url: string): Promise<RunningService> {
  let version;
  try {
    version = await redisVersion(url);
  } catch (error) {
    throw new Error(
      `连不上 ${redactUrl(url)}：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (compareVersions(version, REDIS.minVersion) < 0)
    throw new Error(tooOldMessage(REDIS, version));

  let databases = 16;
  const probe = await connect(url);
  try {
    const config = await probe.configGet('databases');
    const value = Number(config['databases']);
    if (Number.isInteger(value) && value > 0) databases = value;
  } catch {
    // 不允许 CONFIG GET 时按默认的 16 个库算，SELECT 失败时自然停下
  } finally {
    probe.destroy();
  }

  const token = randomBytes(6).toString('hex');
  const busy: number[] = [];
  const nonEmpty: number[] = [];
  for (let db = 1; db < databases; db += 1) {
    let lease: RedisClientType;
    try {
      lease = await connect(withDatabase(url, db), `${LEASE_PREFIX}pending:${token}`);
    } catch (error) {
      if (/DB index is out of range|invalid DB index|SELECT is not allowed/i.test(String(error)))
        break;
      throw new Error(
        `${redactUrl(url)} 选不了 ${db} 号库：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    let claimed = false;
    try {
      const locked = await lease.set(ALLOCATING_KEY, token, {
        condition: 'NX',
        expiration: { type: 'PX', value: 10_000 },
      });
      if (locked !== 'OK') {
        busy.push(db);
      } else {
        try {
          const owners = (await lease.clientList()).filter(
            (client) => Number(client.db) === db && client.name.startsWith(`${LEASE_PREFIX}owner:`),
          );
          if (owners.length > 0) busy.push(db);
          else if ((await lease.dbSize()) > 1) nonEmpty.push(db);
          else {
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
    } catch (error) {
      lease.destroy();
      throw new Error(
        `${redactUrl(url)} 上没法确认 ${db} 号库有没有别人在用（需要允许 SET、EVAL、CLIENT LIST、CLIENT SETNAME）：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    if (!claimed) {
      lease.destroy();
      continue;
    }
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
        await lease.flushDb();
        return {};
      },
      close: () =>
        (closed ??= (async () => {
          try {
            await lease.flushDb();
          } catch (error) {
            process.stderr.write(
              `没能清空 ${db} 号库：${error instanceof Error ? error.message : String(error)}\n`,
            );
          }
          lease.destroy();
        })()),
    };
  }
  const parts = [
    busy.length > 0 ? `${busy.join('、')} 号库正被其他判题占用` : '',
    nonEmpty.length > 0
      ? `${nonEmpty.join('、')} 号库里有数据（可能是你自己的数据，也可能是被强制结束的判题留下的；确认没用后可以用 redis-cli -n <编号> FLUSHDB 清空）`
      : '',
  ].filter((part) => part !== '');
  throw new Error(`${redactUrl(url)} 没有空闲的编号库：${parts.join('；') || '只有 0 号库'}`);
}

function privateInstance(
  url: string,
  extra: Pick<RunningService, 'source' | 'version' | 'detail' | 'died'>,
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
        await client.flushAll();
      } finally {
        client.destroy();
      }
      return {};
    },
    close: () => (closed ??= stop()),
  };
}

export async function startLocalRedis(
  install: LocalInstall,
  ctx: StartContext,
): Promise<RunningService> {
  const root = makeTempDir('mll-redis-');
  try {
    const { server, url, version } = await withPortRetry(async (port) => {
      const server = spawnServer(
        install.programs['redis-server']!,
        [
          '--port',
          String(port),
          '--bind',
          '127.0.0.1',
          '--protected-mode',
          'yes',
          // 不落盘：临时实例的数据用完就扔
          '--save',
          '',
          '--appendonly',
          'no',
          '--dir',
          root,
          '--daemonize',
          'no',
          '--loglevel',
          'warning',
        ],
        ctx.env,
      );
      const url = `redis://127.0.0.1:${port}`;
      try {
        const version = await waitReady(() => redisVersion(url), {
          timeoutMs: ctx.startupTimeoutMs,
          died: server.exited,
          what: 'Redis',
        });
        return { server, url, version };
      } catch (error) {
        await server.stop([]);
        if (PORT_TAKEN.test(server.output())) throw new PortTakenError(server.output());
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}：${lastLines(server.output())}`,
          { cause: error },
        );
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
  const { container, version } = await startContainer(
    REDIS,
    ctx,
    { command: ['--save', '', '--appendonly', 'no'] },
    (port) => redisVersion(`redis://127.0.0.1:${port}`),
  );
  return privateInstance(
    `redis://127.0.0.1:${container.hostPort}`,
    { source: 'docker', version, detail: `${REDIS.dockerImage}，容器 ${container.name}` },
    () => removeContainer(container.name, ctx.env),
  );
}
