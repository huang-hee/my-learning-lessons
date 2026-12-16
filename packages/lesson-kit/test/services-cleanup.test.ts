import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { createClient } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectService,
  startPostgres,
  startRedis,
  type PostgresService,
  type RedisService,
} from '../src/services/index.ts';
import {
  cleanEnv,
  isAlive,
  isWindows,
  localPostgres,
  localRedis,
  until,
} from './services-helpers.ts';

/**
 * 判题进程的四种结束方式：正常 stop、断言失败（不 stop 就退出）、Ctrl+C、被强制结束；另加忘了 stop。
 * 判题进程用 fixtures/service-user.ts 模拟。Ctrl+C 和强制结束都向它的整个进程组发信号，
 * 和终端、课程命令（pnpm lesson test 超时时结束整棵进程树）的做法一致。
 */

const USER = fileURLToPath(new URL('./fixtures/service-user.ts', import.meta.url));

interface Info {
  kind: string;
  url: string;
  source: string;
  guardPid: number;
  serverPid?: number;
  dir?: string;
  database?: string;
}

type Ending = 'stop' | 'throw' | 'forget' | 'SIGINT' | 'SIGKILL';

async function runUser(
  ending: Ending,
  kinds: string,
  source: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<Info[]> {
  const mode = ending === 'SIGINT' || ending === 'SIGKILL' ? 'wait' : ending;
  const child = spawn(
    process.execPath,
    [USER, mode, kinds, ...(source === undefined ? [] : [source])],
    {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      // 自成进程组，下面向整个组发信号，模拟终端的 Ctrl+C 和课程命令结束进程树
      detached: true,
    },
  );
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => resolve(code)),
  );
  const lines = createInterface({ input: child.stdout });
  const infos = await new Promise<Info[]>((resolve, reject) => {
    lines.once('line', (line) => resolve(JSON.parse(line) as Info[]));
    void exited.then(() => reject(new Error(`判题进程提前退出：${stderr}`)));
  });
  if (mode === 'wait') process.kill(-child.pid!, ending);
  const code = await exited;
  if (ending === 'stop' || ending === 'forget') expect(code).toBe(0);
  if (ending === 'throw') expect(code).not.toBe(0);
  return infos;
}

async function expectLocalCleaned(infos: Info[]): Promise<void> {
  for (const info of infos) {
    await until(() => !isAlive(info.guardPid), `${info.kind} 的看护进程退出`);
    expect(info.serverPid).toBeGreaterThan(0);
    await until(() => !isAlive(info.serverPid!), `${info.kind} 服务进程退出`);
    await until(() => !existsSync(info.dir!), `${info.kind} 临时目录 ${info.dir} 被删除`);
  }
}

// forget：忘了调用 stop，进程照样能自然结束（看护进程不拖住事件循环），随后清理
const ENDINGS: readonly Ending[] = ['stop', 'throw', 'forget', 'SIGINT', 'SIGKILL'];

// 本机装了哪种就测哪种：CI 的运行器上只有 PostgreSQL
const localKinds = [
  ...(localPostgres === undefined ? [] : ['postgres']),
  ...(localRedis === undefined ? [] : ['redis']),
];
const localSkip = isWindows
  ? '（Windows 上没有进程组信号，跳过）'
  : localKinds.length === 0
    ? '（这台机器没有安装 PostgreSQL 和 Redis，跳过）'
    : `（这台机器测 ${localKinds.join('、')}）`;

describe.skipIf(isWindows || localKinds.length === 0)(
  `本机实例在判题进程各种结束方式下都被清理${localSkip}`,
  () => {
    for (const ending of ENDINGS) {
      it(
        ending,
        async () => {
          const infos = await runUser(ending, localKinds.join(','), 'local', cleanEnv());
          expect(infos.map((info) => info.source)).toEqual(localKinds.map(() => 'local'));
          await expectLocalCleaned(infos);
        },
        120_000,
      );
    }
  },
);

// 外部地址用默认来源起的实例充当：本机没有 Redis 时（如 CI）由 Docker 提供
const env = cleanEnv();
const [pgSource, redisSource] = await Promise.all([
  detectService('postgres', { env }),
  detectService('redis', { env }),
]);
const envReady = !isWindows && pgSource.ok && redisSource.ok;

describe.skipIf(!envReady)(
  `外部地址在判题进程各种结束方式下都清理干净：库删掉、编号库清空、占用解除${envReady ? '' : '（这台机器起不了 PostgreSQL 或 Redis，跳过）'}`,
  () => {
    let pg: PostgresService;
    let redis: RedisService;
    beforeAll(async () => {
      [pg, redis] = await Promise.all([startPostgres({ env }), startRedis({ env })]);
    }, 180_000);
    afterAll(async () => {
      await Promise.all([pg?.stop(), redis?.stop()]);
    });

    for (const ending of ENDINGS) {
      it(
        ending,
        async () => {
          const infos = await runUser(
            ending,
            'postgres,redis',
            undefined,
            cleanEnv({ TEST_DATABASE_URL: pg.url, TEST_REDIS_URL: redis.url }),
          );
          expect(infos.map((info) => info.source)).toEqual(['env', 'env']);
          for (const info of infos) await until(() => !isAlive(info.guardPid), '看护进程退出');

          const [pgInfo, redisInfo] = infos as [Info, Info];
          const client = new Client({ connectionString: pg.url });
          await client.connect();
          try {
            const names = (
              await client.query<{ datname: string }>(
                "SELECT datname FROM pg_database WHERE datname LIKE 'mll\\_test\\_%'",
              )
            ).rows.map((row) => row.datname);
            expect(names).not.toContain(new URL(pgInfo.url).pathname.slice(1));
            expect(names).not.toContain(pgInfo.database);
          } finally {
            await client.end();
          }

          const db = Number(new URL(redisInfo.url).pathname.slice(1));
          const redisClient = createClient({ url: redis.url });
          redisClient.on('error', () => {});
          await redisClient.connect();
          try {
            await redisClient.select(db);
            expect(await redisClient.dbSize()).toBe(0);
            const leases = (await redisClient.clientList()).filter((item) =>
              item.name.startsWith('mll-lesson-kit:'),
            );
            expect(leases).toEqual([]);
          } finally {
            redisClient.destroy();
          }
        },
        120_000,
      );
    }
  },
);
