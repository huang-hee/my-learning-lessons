import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ServiceUnavailableError, startPostgres, startRedis } from '../src/services/index.ts';
import { detectService } from '../src/services/detect.ts';
import {
  fakeDocker,
  isAlive,
  isWindows,
  localPostgres,
  localRedis,
  until,
  NO_POSTGRES,
  NO_REDIS,
} from './services-helpers.ts';

/**
 * Docker 来源用假的 docker 命令测（fixtures/fake-docker.mjs）：核对传给 docker 的参数和容器的清理。
 * 「容器」由本机的 postgres / redis-server 充当，所以这些用例需要本机装了它们。真实的 Docker 没有在这里测。
 */

const USER = fileURLToPath(new URL('./fixtures/service-user.ts', import.meta.url));

function runArgs(calls: string[][]): string[] {
  const run = calls.find((call) => call[0] === 'run');
  if (run === undefined) throw new Error('没有调用 docker run');
  return run;
}

describe.skipIf(isWindows)('Docker 来源（假的 docker 命令）', () => {
  it('Docker 没有运行时说明原因，不启动它、不下载镜像', async () => {
    const docker = fakeDocker({ down: true });
    const error = await startPostgres({ env: docker.env, sources: ['docker'] }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as Error).message).toContain('Docker 没有运行');
    expect((error as Error).message).toContain('https://docs.docker.com/get-started/get-docker/');
    expect(docker.calls().map((call) => call[0])).toEqual(['version']);

    const detection = await detectService('redis', { env: docker.env, sources: ['docker'] });
    expect(detection.ok).toBe(false);
    expect(detection.message).toContain('Docker 没有运行');
  }, 120_000);

  it.skipIf(localPostgres === undefined)(
    `PostgreSQL：固定大版本的官方镜像、只映射到 127.0.0.1 的随机端口、带 --rm，结束时删除容器${NO_POSTGRES}`,
    async () => {
      const docker = fakeDocker({ images: ['postgres:18-alpine'] });
      const pg = await startPostgres({ env: docker.env, sources: ['docker'] });
      expect(pg.source).toBe('docker');
      expect(pg.detail).toContain('postgres:18-alpine');
      const args = runArgs(docker.calls());
      expect(args).toEqual(
        expect.arrayContaining([
          '--rm',
          '--detach',
          '--publish',
          '127.0.0.1::5432',
          'postgres:18-alpine',
        ]),
      );
      expect(args).toEqual(expect.arrayContaining(['--env', 'POSTGRES_HOST_AUTH_METHOD=trust']));
      expect(args.join(' ')).toContain('--label mll-lesson-kit');
      expect(docker.calls().some((call) => call[0] === 'pull')).toBe(false);
      const [container] = docker.containers();
      expect(container).toBeDefined();
      const created = await pg.createDatabase();
      expect(created.url).toContain('127.0.0.1');

      await pg.stop();
      expect(docker.containers()).toEqual([]);
      // 先请 PostgreSQL 智能关闭（SIGTERM），再删除容器
      expect(docker.calls()).toContainEqual(['kill', '--signal', 'TERM', container!.name]);
      expect(docker.calls()).toContainEqual(['rm', '--force', container!.name]);
      expect(isAlive(container!.pid)).toBe(false);
    },
    120_000,
  );

  it.skipIf(localRedis === undefined)(
    `Redis：镜像不在本机时先下载并告诉使用者${NO_REDIS}`,
    async () => {
      const docker = fakeDocker();
      const redis = await startRedis({ env: docker.env, sources: ['docker'] });
      try {
        expect(redis.source).toBe('docker');
        const calls = docker.calls();
        expect(calls).toContainEqual(['pull', 'redis:8-alpine']);
        const args = runArgs(calls);
        expect(args).toEqual(
          expect.arrayContaining(['--publish', '127.0.0.1::6379', 'redis:8-alpine']),
        );
        // 不落盘
        expect(args.slice(args.indexOf('redis:8-alpine') + 1)).toEqual([
          '--save',
          '',
          '--appendonly',
          'no',
        ]);
      } finally {
        await redis.stop();
      }
      expect(docker.containers()).toEqual([]);
    },
    120_000,
  );

  it.skipIf(localRedis === undefined)(
    `判题进程被强制结束时，容器也被删除${NO_REDIS}`,
    async () => {
      const docker = fakeDocker({ images: ['redis:8-alpine'] });
      const child = spawn(process.execPath, [USER, 'wait', 'redis', 'docker'], {
        env: docker.env,
        stdio: ['ignore', 'pipe', 'inherit'],
        detached: true,
      });
      const exited = new Promise((resolve) => child.once('exit', resolve));
      const [info] = await new Promise<{ guardPid: number }[]>((resolve) =>
        createInterface({ input: child.stdout }).once('line', (line) =>
          resolve(JSON.parse(line) as { guardPid: number }[]),
        ),
      );
      expect(docker.containers()).toHaveLength(1);
      process.kill(-child.pid!, 'SIGKILL');
      await exited;
      await until(() => docker.containers().length === 0, '容器被删除');
      await until(() => !isAlive(info!.guardPid), '看护进程退出');
    },
    120_000,
  );
});
