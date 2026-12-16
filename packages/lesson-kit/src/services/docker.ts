import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

/**
 * 用 docker 命令起临时容器。只用已经在运行的 Docker：不启动 Docker Desktop，
 * 镜像不在本机时由 docker run 按需下载（第一次会慢一些）。
 * 容器只把端口映射到 127.0.0.1 的随机端口，带 --rm，结束时 docker rm -f。
 */

/** 容器都带这个标签，方便使用者用 docker ps --filter label=mll-lesson-kit 找到 */
export const CONTAINER_LABEL = 'mll-lesson-kit';

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** 没能运行（找不到 docker）或超时 */
  error?: string;
}

export function runDocker(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn('docker', [...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: null, stdout, stderr, error: `${timeoutMs / 1000} 秒内没有结束` });
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      const code = (error as NodeJS.ErrnoException).code;
      resolve({
        code: null,
        stdout,
        stderr,
        error: code === 'ENOENT' ? '没有找到 docker 命令' : error.message,
      });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

export interface DockerStatus {
  ok: boolean;
  /** Docker 服务端的版本 */
  version?: string;
  /** 不可用的原因 */
  reason?: string;
}

/** Docker 装了而且正在运行。只问服务端的版本，不会启动 Docker。 */
export async function dockerStatus(env: NodeJS.ProcessEnv): Promise<DockerStatus> {
  const result = await runDocker(['version', '--format', '{{.Server.Version}}'], env, 15_000);
  if (result.error !== undefined) return { ok: false, reason: result.error };
  if (result.code !== 0 || result.stdout.trim() === '') {
    return {
      ok: false,
      reason: `装了 docker 命令，但 Docker 没有运行（${firstLine(result.stderr) || '连不上 Docker 服务'}）。打开 Docker Desktop 后重试`,
    };
  }
  return { ok: true, version: result.stdout.trim() };
}

export function imagePresent(image: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return runDocker(['image', 'inspect', '--format', '{{.Id}}', image], env, 15_000).then(
    (result) => result.code === 0,
  );
}

export interface RunContainerOptions {
  image: string;
  containerPort: number;
  /** 容器的环境变量 */
  containerEnv?: Record<string, string>;
  /** 镜像名后面的参数，传给容器里的服务 */
  command?: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

export interface Container {
  name: string;
  hostPort: number;
}

export async function runContainer(options: RunContainerOptions): Promise<Container> {
  const name = `mll-${options.image.split(':')[0]}-${randomBytes(5).toString('hex')}`;
  const args = [
    'run',
    '--detach',
    '--rm',
    '--name',
    name,
    '--label',
    CONTAINER_LABEL,
    '--label',
    `${CONTAINER_LABEL}.owner-pid=${process.pid}`,
    // 只映射到本机回环地址的随机端口，局域网里的其他机器连不上
    '--publish',
    `127.0.0.1::${options.containerPort}`,
    ...Object.entries(options.containerEnv ?? {}).flatMap(([key, value]) => [
      '--env',
      `${key}=${value}`,
    ]),
    options.image,
    ...(options.command ?? []),
  ];
  const run = await runDocker(args, options.env, options.timeoutMs);
  if (run.error !== undefined || run.code !== 0) {
    // 超时时容器可能已经建好，一并删掉
    await removeContainer(name, options.env);
    throw new Error(
      `docker run 没有成功：${run.error ?? (firstLine(run.stderr) || `退出码 ${run.code}`)}`,
    );
  }
  const port = await runDocker(['port', name, `${options.containerPort}/tcp`], options.env, 15_000);
  const hostPort = Number(/:(\d+)\s*$/m.exec(port.stdout)?.[1] ?? NaN);
  if (!Number.isInteger(hostPort)) {
    await removeContainer(name, options.env);
    throw new Error(
      `查不到容器 ${name} 映射出来的端口：${firstLine(port.stderr) || port.stdout.trim()}`,
    );
  }
  return { name, hostPort };
}

/**
 * 先向容器里的服务发 signal，最多等 waitMs 让它自己退出，再删除容器。
 * PostgreSQL 镜像的 docker stop 发的是 SIGINT（快速关闭），这里先发 SIGTERM（智能关闭），理由同本机实例。
 */
export async function stopContainer(
  name: string,
  env: NodeJS.ProcessEnv,
  signal: string,
  waitMs: number,
): Promise<void> {
  await runDocker(['kill', '--signal', signal, name], env, 15_000);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const state = await runDocker(['inspect', '--format', '{{.State.Running}}', name], env, 15_000);
    // 带 --rm 的容器退出后就不在了，inspect 会失败
    if (state.code !== 0 || state.stdout.trim() !== 'true') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await removeContainer(name, env);
}

export async function removeContainer(name: string, env: NodeJS.ProcessEnv): Promise<void> {
  await runDocker(['rm', '--force', name], env, 30_000);
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? '';
}
