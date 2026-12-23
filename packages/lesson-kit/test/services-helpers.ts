import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, vi } from 'vitest';
import { locate } from '../src/services/locate.ts';

// 这些用例要真的启动 PostgreSQL、Redis 和子进程：线上机器比开发机慢 3～5 倍，
// 没写限时的用例和钩子也留足时间，不用 Vitest 默认的 5 秒、10 秒
vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

/** 本机有没有能用的程序；没有时相关用例跳过（CI 的运行器上没有 Redis，Redis 由 Docker 提供） */
export const localPostgres = locate('postgres').found;
export const localRedis = locate('redis').found;
export const isWindows = process.platform === 'win32';
/** 跳过时写进用例名的原因 */
export const NO_POSTGRES =
  localPostgres === undefined
    ? '（这台机器没有安装 PostgreSQL 16 以上的 initdb、postgres，跳过）'
    : '';
export const NO_REDIS =
  localRedis === undefined ? '（这台机器没有安装 Redis 7.2 以上的 redis-server，跳过）' : '';

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM：进程在，只是没有权限发信号
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export interface Semaphore {
  id: string;
  key: number;
  creator: number;
}

/**
 * 键从 key 往后排的 PostgreSQL 信号量组和它们的创建者。只有 macOS 的 PostgreSQL 用 System V 信号量，
 * 别的系统返回空。键取自数据目录的 inode，同时启动的实例的键互相交错，所以要按创建者分清是谁的。
 */
export function semaphoresFrom(key: number): Semaphore[] {
  if (process.platform !== 'darwin') return [];
  return spawnSync('ipcs', ['-s', '-a'], { encoding: 'utf8' })
    .stdout.split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => {
      const offset = Number(fields[2]) - key;
      return fields[0] === 's' && offset >= 0 && offset < 64;
    })
    .map(([, id = '', itemKey = '', , , , , , count = '']) => {
      // 4 是 GETPID：PostgreSQL 建好一组信号量后，在最后一个上做的那次操作留下自己的进程号
      const script = 'printf "%d", semctl($ARGV[0], $ARGV[1], 4, 0) || 0';
      const pid = spawnSync('perl', ['-e', script, id, String(Number(count) - 1)], {
        encoding: 'utf8',
      }).stdout;
      return { id, key: Number(itemKey), creator: Number(pid) };
    });
}

export async function until(
  condition: () => boolean | Promise<boolean>,
  what: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`等待超时：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** 在系统临时目录建一个目录，当前用例结束时删掉（只能在用例里调用） */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 环境变量里去掉来源相关的设置，测试自己决定用哪种来源 */
export function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env['TEST_DATABASE_URL'];
  delete env['TEST_REDIS_URL'];
  return { ...env, ...extra };
}

export interface FakeDocker {
  dir: string;
  env: NodeJS.ProcessEnv;
  /** 每次调用 docker 的参数 */
  calls(): string[][];
  /** 还在运行的「容器」 */
  containers(): { name: string; image: string; pid: number; dir: string; args: string[] }[];
}

const FAKE_DOCKER = fileURLToPath(new URL('./fixtures/fake-docker.mjs', import.meta.url));

/** 在临时目录放一个叫 docker 的脚本，PATH 里排在最前面 */
export function fakeDocker(options: { down?: boolean; images?: string[] } = {}): FakeDocker {
  const dir = tempDir('fake-docker-');
  const bin = join(dir, 'bin');
  const script = join(bin, 'docker');
  writeFileSync(join(dir, 'images.json'), JSON.stringify(options.images ?? []));
  mkdirSync(bin);
  writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_DOCKER}" -- "$@"\n`);
  chmodSync(script, 0o755);
  const env = cleanEnv({
    PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}`,
    FAKE_DOCKER_DIR: dir,
    FAKE_DOCKER_PG_BIN: localPostgres?.dir ?? '',
    FAKE_DOCKER_REDIS_BIN: localRedis?.dir ?? '',
    ...(options.down === true ? { FAKE_DOCKER_DOWN: '1' } : {}),
  });
  return {
    dir,
    env,
    calls: () =>
      existsSync(join(dir, 'calls.jsonl'))
        ? readFileSync(join(dir, 'calls.jsonl'), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as string[])
        : [],
    containers: () => {
      const containers = join(dir, 'containers');
      if (!existsSync(containers)) return [];
      return readdirSync(containers).map(
        (name) =>
          JSON.parse(readFileSync(join(containers, name), 'utf8')) as ReturnType<
            FakeDocker['containers']
          >[number],
      );
    },
  };
}
