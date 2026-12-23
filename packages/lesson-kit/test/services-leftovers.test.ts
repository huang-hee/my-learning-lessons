import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startPostgres, startRedis } from '../src/services/index.ts';
import { sharedMemoryUsage } from '../src/services/ipc.ts';
import {
  cleanEnv,
  fakeDocker,
  isAlive,
  isWindows,
  localPostgres,
  localRedis,
  NO_POSTGRES,
  NO_REDIS,
  semaphoresFrom,
  until,
} from './services-helpers.ts';

/**
 * 用各种方式结束正在用临时服务的程序，核对系统里不多出 System V 共享内存段、信号量、进程和临时目录。
 * 每条用例用自己的 TMPDIR：里面的数据目录都是本用例的，段和信号量按数据目录的 inode 认（PostgreSQL 拿它当键），
 * 同一台机器上别的 PostgreSQL 不影响结果，也不会被动到。
 */

const USER = fileURLToPath(new URL('./fixtures/service-user.ts', import.meta.url));
const CLI = fileURLToPath(new URL('../src/services/cli.ts', import.meta.url));
const SUPERVISOR = fileURLToPath(new URL('../src/vite-agent/supervisor.ts', import.meta.url));
const isMac = process.platform === 'darwin';

let tmp: string;
/** 本用例的数据目录对应的键 */
let keys: Set<number>;
/** 本用例起过的进程，收尾时结束还在的 */
let pids: Set<number>;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'leftovers-')));
  keys = new Set();
  pids = new Set();
});

/** 本用例的段的编号：键就是数据目录的 inode */
function ownSegments(): string[] {
  if (!isMac) return [];
  return spawnSync('ipcs', ['-m'], { encoding: 'utf8' })
    .stdout.split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([type, , key]) => type === 'm' && keys.has(Number(key)))
    .map(([, id = '']) => id);
}

/** 本用例留下的信号量组的编号：键在范围里、创建者已经退出（别的正在运行的实例的键可能正好相邻） */
const ownSemaphores = () => [
  ...new Set(
    [...keys]
      .flatMap(semaphoresFrom)
      .filter(({ creator }) => creator > 0 && !isAlive(creator))
      .map(({ id }) => id),
  ),
];

function processesIn(dir: string): number[] {
  return spawnSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter((line) => line.includes(dir) && !line.includes('ps -A'))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

function rememberKeys(): void {
  for (const name of readdirSync(tmp)) {
    const data = join(tmp, name, 'data');
    if (existsSync(data)) keys.add(Number(statSync(data, { bigint: true }).ino & 0xffff_ffffn));
  }
}

const CLEAN = { segments: 0, semaphores: 0, processes: 0, directories: [] as string[] };

function residue(): typeof CLEAN {
  return {
    segments: ownSegments().length,
    semaphores: ownSemaphores().length,
    processes: new Set([...processesIn(tmp), ...[...pids].filter(isAlive)]).size,
    directories: readdirSync(tmp).filter((name) => /^(mll-|agent-backend-)/.test(name)),
  };
}

async function expectClean(what: string): Promise<void> {
  let last = residue();
  await until(
    () => JSON.stringify((last = residue())) === JSON.stringify(CLEAN),
    `${what}没有残留`,
    20_000,
  ).catch(() => {});
  expect(last).toEqual(CLEAN);
}

// 用例不通过时也不把残留留给使用者的机器
afterEach(async () => {
  for (const pid of new Set([...processesIn(tmp), ...pids])) {
    if (!isAlive(pid)) continue;
    process.kill(pid, 'SIGINT');
    await until(() => !isAlive(pid), `进程 ${pid} 退出`, 10_000).catch(() => {});
  }
  for (const id of ownSegments()) spawnSync('ipcrm', ['-m', id]);
  for (const id of ownSemaphores()) spawnSync('ipcrm', ['-s', id]);
  rmSync(tmp, { recursive: true, force: true });
});

const env = (extra: NodeJS.ProcessEnv = {}) => cleanEnv({ TMPDIR: tmp, ...extra });

interface User {
  pid: number;
  guards: number[];
  exited: Promise<unknown>;
}

/** 起一个正在用临时服务的「判题进程」，自成进程组 */
async function startUser(mode: string, kind: 'postgres' | 'redis'): Promise<User> {
  const child = spawn(process.execPath, [USER, mode, kind, 'local'], {
    env: env(),
    stdio: ['ignore', 'pipe', 'ignore'],
    detached: true,
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  pids.add(child.pid!);
  const infos = await new Promise<{ guardPid: number; serverPid: number }[]>((resolve, reject) => {
    createInterface({ input: child.stdout }).once('line', (line) =>
      resolve(JSON.parse(line) as { guardPid: number; serverPid: number }[]),
    );
    void exited.then(() => reject(new Error('判题进程提前退出')));
  });
  rememberKeys();
  for (const info of infos) {
    pids.add(info.guardPid);
    pids.add(info.serverPid);
  }
  return { pid: child.pid!, guards: infos.map((info) => info.guardPid), exited };
}

/** 从最深的子进程开始逐个强制结束，和编辑器停止任务、编程工具结束超时命令的做法一致 */
function killTree(pid: number): void {
  const children = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).stdout;
  for (const child of children.split('\n').filter((line) => line !== '')) killTree(Number(child));
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // 父进程先一步退出、它跟着退出了
  }
}

/** 运行命令行入口，起好后关掉标准输入，等它收尾退出 */
async function runCli(
  kind: 'postgres' | 'redis',
  wrapper: readonly string[] = [],
): Promise<{ code: number | null; stderr: string }> {
  const [file, ...args] = [...wrapper, process.execPath, CLI, kind, '--sources', 'local'];
  const child = spawn(file, args, { env: env(), stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { code, stderr };
}

describe.skipIf(isWindows || localPostgres === undefined)(
  `临时的 PostgreSQL 不留残留${NO_POSTGRES}`,
  () => {
    it('正常结束、断言失败、忘了 stop：看护进程随即收尾', async () => {
      for (const mode of ['stop', 'throw', 'forget']) {
        const user = await startUser(mode, 'postgres');
        await user.exited;
        await expectClean(mode);
      }
    }, 120_000);

    it('Ctrl+C、判题进程被强制结束、整个进程组被强制结束：看护进程随即收尾', async () => {
      for (const [signal, whole] of [
        ['SIGINT', true],
        ['SIGKILL', false],
        ['SIGKILL', true],
      ] as const) {
        const user = await startUser('wait', 'postgres');
        process.kill(whole ? -user.pid : user.pid, signal);
        await user.exited;
        await expectClean(`${signal}${whole ? '（进程组）' : ''}`);
      }
    }, 120_000);

    it('看护进程自己被强制结束：下一次启动时停掉留下的 PostgreSQL 并收回', async () => {
      const user = await startUser('wait', 'postgres');
      process.kill(user.guards[0]!, 'SIGKILL');
      process.kill(user.pid, 'SIGKILL');
      await user.exited;
      expect(residue().processes).toBeGreaterThan(0);
      expect((await runCli('postgres')).code).toBe(0);
      await expectClean('下一次启动之后');
    }, 120_000);

    it('整棵进程树被强制结束（编辑器停止任务、编程工具结束超时的命令）：下一次启动时收回', async () => {
      const user = await startUser('wait', 'postgres');
      killTree(user.pid);
      await user.exited;
      if (isMac) await until(() => residue().segments === 1, 'PostgreSQL 被强制结束后留下段');
      expect((await runCli('postgres')).code).toBe(0);
      await expectClean('下一次启动之后');
    }, 120_000);

    it('initdb 进行到一半被打断：SIGTERM 马上收尾；看护进程或整棵进程树被强制结束时由下一次启动收回', async () => {
      for (const ending of ['SIGTERM', '看护进程 SIGKILL', '进程树 SIGKILL']) {
        const child = spawn(process.execPath, [CLI, 'postgres', '--sources', 'local'], {
          env: env(),
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        pids.add(child.pid!);
        const exited = new Promise((resolve) => child.once('exit', resolve));
        // initdb 里的单用户 postgres 已经建好段
        await until(
          () => {
            rememberKeys();
            return isMac ? ownSegments().length > 0 : processesIn(tmp).length > 0;
          },
          'initdb 开始',
          30_000,
        );
        if (ending === '进程树 SIGKILL') killTree(child.pid!);
        else child.kill(ending === 'SIGTERM' ? 'SIGTERM' : 'SIGKILL');
        await exited;
        if (ending !== 'SIGTERM') expect((await runCli('postgres')).code).toBe(0);
        await expectClean(ending);
      }
    }, 120_000);

    it.skipIf(!isMac)(
      'macOS 沙盒禁止共享内存：不启动 PostgreSQL，说明原因和办法，不留段',
      async () => {
        const total = sharedMemoryUsage()!.segments.length;
        const profiles = [
          '(version 1)(allow default)(deny ipc-sysv-sem)(deny ipc-sysv-shm)',
          '(version 1)(allow default)(deny ipc-sysv-sem)',
          '(version 1)(allow default)(deny ipc-sysv-shm)',
        ];
        for (const profile of profiles) {
          for (let round = 0; round < 5; round += 1) {
            const result = await runCli('postgres', ['sandbox-exec', '-p', profile]);
            rememberKeys();
            expect(result.code).toBe(3);
            expect(result.stderr).toContain('沙盒');
            expect(result.stderr).toContain('在自己的终端里运行');
          }
        }
        await expectClean('沙盒里运行之后');
        // 别的程序也可能在起停 PostgreSQL，只要求没有一次一个地涨
        expect(sharedMemoryUsage()!.segments.length).toBeLessThan(total + 8);
        expect((await runCli('postgres')).code).toBe(0);
      },
      120_000,
    );

    it('收回时不碰没登记的目录、登记的看护进程还在的目录', async () => {
      const unknown = join(tmp, 'mll-postgres-unknown');
      mkdirSync(unknown);
      writeFileSync(join(unknown, 'note.txt'), '不是课程工具登记的');
      const pg = await startPostgres({ env: env(), sources: ['local'] });
      rememberKeys();
      const second = await startPostgres({ env: env(), sources: ['local'] });
      await second.stop();
      expect(readFileSync(join(unknown, 'note.txt'), 'utf8')).toContain('不是课程工具');
      const database = await pg.createDatabase();
      expect(database.name).toMatch(/^mll_test_/);
      await pg.stop();
      rmSync(unknown, { recursive: true });
      await expectClean('停止之后');
    }, 120_000);
  },
);

describe.skipIf(isWindows || localRedis === undefined)(`临时的 Redis 不留残留${NO_REDIS}`, () => {
  it('看护进程被强制结束、整棵进程树被强制结束：下一次启动时收回', async () => {
    for (const whole of [false, true]) {
      const user = await startUser('wait', 'redis');
      if (whole) killTree(user.pid);
      else {
        process.kill(user.guards[0]!, 'SIGKILL');
        process.kill(user.pid, 'SIGKILL');
      }
      await user.exited;
      expect((await runCli('redis')).code).toBe(0);
      await expectClean('下一次启动之后');
    }
  }, 120_000);

  it('Docker 来源（假的 docker 命令）：看护进程被强制结束后留下的容器，下一次启动时删掉', async () => {
    const docker = fakeDocker({ images: ['redis:8-alpine'] });
    const child = spawn(process.execPath, [USER, 'wait', 'redis', 'docker'], {
      env: { ...docker.env, TMPDIR: tmp },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const [info] = await new Promise<{ guardPid: number }[]>((resolve) =>
      createInterface({ input: child.stdout }).once('line', (line) =>
        resolve(JSON.parse(line) as { guardPid: number }[]),
      ),
    );
    const [old] = docker.containers();
    pids.add(old!.pid);
    process.kill(info!.guardPid, 'SIGKILL');
    child.kill('SIGKILL');
    await exited;
    const redis = await startRedis({ env: { ...docker.env, TMPDIR: tmp }, sources: ['docker'] });
    try {
      expect(docker.containers().map((container) => container.name)).not.toContain(old!.name);
    } finally {
      await redis.stop();
    }
    expect(docker.containers()).toEqual([]);
  }, 120_000);
});

describe.skipIf(isWindows)('页面示例的 Agent 服务不留残留', () => {
  it('看护进程被强制结束：下一次启动时停掉留下的服务，删掉临时目录', async () => {
    const service = join(tmp, 'service');
    mkdirSync(join(service, 'src'), { recursive: true });
    writeFileSync(join(service, 'src', 'main.ts'), 'setInterval(() => {}, 1000);\n');
    const launch = () => {
      const child = spawn(process.execPath, [SUPERVISOR, service], {
        env: env(),
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      pids.add(child.pid!);
      const exited = new Promise((resolve) => child.once('exit', resolve));
      const ready = new Promise<number>((resolve) =>
        createInterface({ input: child.stdout }).once('line', (line) =>
          resolve(Number(line.split(':')[1])),
        ),
      );
      return { child, exited, ready };
    };
    const first = launch();
    const servicePid = await first.ready;
    pids.add(servicePid);
    first.child.kill('SIGKILL');
    await first.exited;
    expect(isAlive(servicePid)).toBe(true);

    const second = launch();
    pids.add(await second.ready);
    expect(isAlive(servicePid)).toBe(false);
    second.child.stdin.end();
    await second.exited;
    await expectClean('停止之后');
  }, 60_000);
});
