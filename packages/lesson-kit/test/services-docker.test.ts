import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  pullServiceImage,
  ServiceUnavailableError,
  startPostgres,
  startRedis,
} from '../src/services/index.ts';
import { runContainer } from '../src/services/docker.ts';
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
      // 随机密码带在地址里，经由 --env-file 进容器，不出现在 docker 的命令行参数里
      const password = decodeURIComponent(new URL(pg.url).password);
      expect(password).toMatch(/^[0-9a-f]{36}$/);
      expect(args).toContain('--env-file');
      expect(args.join(' ')).not.toContain(password);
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
        // 不落盘；密码由容器里的 shell 写进配置文件，不出现在命令行参数里
        const command = args.slice(args.indexOf('redis:8-alpine') + 1).join(' ');
        expect(command).toContain('--save "" --appendonly no');
        const password = decodeURIComponent(new URL(redis.url).password);
        expect(password).toMatch(/^[0-9a-f]{36}$/);
        expect(args.join(' ')).not.toContain(password);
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

describe.skipIf(isWindows)('Docker 镜像下载和容器清理（假的 docker 命令）', () => {
  it('下载镜像时用中文报告进度，下载完成后镜像在本机', async () => {
    const docker = fakeDocker();
    const notes: string[] = [];
    await pullServiceImage('redis', { env: docker.env, note: (text) => notes.push(text) });
    expect(notes[0]).toContain('正在下载镜像 redis:8-alpine');
    expect(notes.join('\n')).toContain('已完成');
    expect(notes.at(-1)).toContain('下载完成');
    expect(docker.calls()).toContainEqual(['pull', 'redis:8-alpine']);
  });

  it('下载失败时给出中文说明和下一步', async () => {
    const docker = fakeDocker();
    const env = {
      ...docker.env,
      FAKE_DOCKER_PULL_FAIL:
        'Error response from daemon: toomanyrequests: You have reached your pull rate limit.',
    };
    const error = await pullServiceImage('postgres', { env, note: () => {} }).catch(
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toContain('下载镜像 postgres:18-alpine 没有成功');
    expect(error?.message).toContain('Docker Hub 限制了匿名下载的次数');
    expect(error?.message).toContain('toomanyrequests');
  });

  it.skipIf(localRedis === undefined)(
    `docker run 超时后 Docker 才把容器建出来，也会被删掉${NO_REDIS}`,
    async () => {
      const docker = fakeDocker({ images: ['redis:8-alpine'] });
      const error = await runContainer({
        image: 'redis:8-alpine',
        containerPort: 6379,
        env: { ...docker.env, FAKE_DOCKER_RUN_DELAY_MS: '4000' },
        timeoutMs: 3000,
      }).then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
      expect(error?.message).toContain('docker run 没有成功');
      // 清理过程中容器出现过（docker run 3 秒超时，4 秒后才建出来），最后一个不剩
      expect(docker.calls().some((call) => call[0] === 'rm')).toBe(true);
      expect(docker.containers()).toEqual([]);
    },
  );
});
