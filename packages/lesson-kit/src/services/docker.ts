import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { isGone } from './ipc.ts';
import { claimTempDir, removeDir } from './leftovers.ts';
import type { ServiceSpec } from './shared.ts';

/**
 * 用 docker 命令起临时容器。只用已经在运行的 Docker：不启动 Docker Desktop。
 * 镜像不在本机时先下载（课程命令在判题之前就做，见 pullImage）。
 * 容器只把端口映射到 127.0.0.1 的随机端口，带 --rm 和 mll-lesson-kit 标签，结束时 docker rm --force。
 */

/** 容器都带这个标签，方便使用者用 docker ps --filter label=mll-lesson-kit 找到 */
export const CONTAINER_LABEL = 'mll-lesson-kit';
/** 记着是哪个看护进程起的，收尾时按它把自己的容器一个不落地删掉 */
const OWNER_LABEL = `${CONTAINER_LABEL}.owner-pid`;
/** 看护进程在哪台机器（或哪个容器）上：几台机器共用一个 Docker 时，只有同一台上的进程号才能拿来判断 */
const HOST_LABEL = `${CONTAINER_LABEL}.owner-host`;

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** 没能运行（找不到 docker）、超时或被中止 */
  error?: string;
}

export interface RunDockerOptions {
  signal?: AbortSignal;
  /** 每收到一行输出（标准输出和标准错误）调用一次 */
  onLine?: (line: string) => void;
}

export function runDocker(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  options: RunDockerOptions = {},
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn('docker', [...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let pending = '';
    const lines = (chunk: string) => {
      if (options.onLine === undefined) return;
      pending += chunk;
      const parts = pending.split(/\r?\n/);
      pending = parts.pop() ?? '';
      for (const line of parts) options.onLine(line);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      lines(chunk.toString('utf8'));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      lines(chunk.toString('utf8'));
    });
    let settled = false;
    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: null, stdout, stderr, error: `${timeoutMs / 1000} 秒内没有结束` });
    }, timeoutMs);
    const onAbort = () => {
      child.kill('SIGKILL');
      finish({ code: null, stdout, stderr, error: '被中止' });
    };
    if (options.signal?.aborted === true) onAbort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.once('error', (error) => {
      const code = (error as NodeJS.ErrnoException).code;
      finish({
        code: null,
        stdout,
        stderr,
        error: code === 'ENOENT' ? '没有找到 docker 命令' : error.message,
      });
    });
    child.once('close', (code) => finish({ code, stdout, stderr }));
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

/** 下载镜像最长等多久：慢的网络第一次下载一两百 MB 也够 */
export const PULL_TIMEOUT_MS = 15 * 60_000;

/** 把 docker pull 的英文报错翻成能照着做的中文说明 */
export function describePullFailure(image: string, detail: string): string {
  const hint = /toomanyrequests|rate limit/i.test(detail)
    ? 'Docker Hub 限制了匿名下载的次数，过一段时间再试，或运行 docker login 登录后再试'
    : /timeout|no such host|connection refused|network is unreachable|connection reset|EOF/i.test(
          detail,
        )
      ? '连不上 Docker Hub：检查网络；公司或校园网络可能要在 Docker Desktop 的 Settings → Resources → Proxies 里配置代理'
      : /manifest unknown|not found/i.test(detail)
        ? `镜像 ${image} 不存在，可能是课程工具写的镜像标签过时了，请反馈`
        : /denied|unauthorized/i.test(detail)
          ? '没有下载这个镜像的权限：运行 docker logout 后重试'
          : /no space left/i.test(detail)
            ? '磁盘空间不够：清理一些空间，或运行 docker system prune 删掉不用的镜像'
            : '看看上面 docker 的原始报错';
  return `下载镜像 ${image} 没有成功：${hint}。也可以改用本机安装的程序或环境变量给的地址（pnpm lesson doctor 会列出办法）。\ndocker 的原始报错：${detail}`;
}

/**
 * 下载镜像，用中文报告进度（已完成几层、用了多久）。失败时抛出中文说明。
 * 课程命令在判题和示例开始之前调用它，下载时间不算进判题的限时。
 */
export async function pullImage(
  spec: Pick<ServiceSpec, 'dockerImage' | 'imageSize'>,
  env: NodeJS.ProcessEnv,
  options: { note: (text: string) => void; signal?: AbortSignal },
): Promise<void> {
  const image = spec.dockerImage;
  options.note(`第一次使用，正在下载镜像 ${image}（${spec.imageSize}），只需要下载这一次……`);
  const started = Date.now();
  const layers = new Set<string>();
  const done = new Set<string>();
  let lastNote = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastNote < 5000) return;
    lastNote = now;
    const seconds = Math.round((now - started) / 1000);
    options.note(
      layers.size === 0
        ? `  正在连接镜像仓库……（已用 ${seconds} 秒）`
        : `  已完成 ${done.size}/${layers.size} 层（已用 ${seconds} 秒）`,
    );
  };
  const heartbeat = setInterval(() => report(), 5000);
  try {
    const result = await runDocker(['pull', image], env, PULL_TIMEOUT_MS, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      onLine: (line) => {
        const match = /^([0-9a-f]{12}): (.+)$/.exec(line.trim());
        if (match === null) return;
        const [, id = '', status = ''] = match;
        layers.add(id);
        if (/Pull complete|Already exists/.test(status)) done.add(id);
        report();
      },
    });
    if (result.error === '被中止') return;
    if (result.error !== undefined || result.code !== 0) {
      const detail =
        result.error ?? (result.stderr.trim().split('\n').at(-1) || `退出码 ${result.code}`);
      throw new Error(describePullFailure(image, detail));
    }
    options.note(
      `  镜像 ${image} 下载完成（用时 ${Math.round((Date.now() - started) / 1000)} 秒）。`,
    );
  } finally {
    clearInterval(heartbeat);
  }
}

export interface RunContainerOptions {
  image: string;
  containerPort: number;
  /** 容器的环境变量。经由只有自己能读的临时文件（--env-file）传入，密码不出现在命令行参数里 */
  containerEnv?: Record<string, string>;
  /** 换掉镜像的入口程序 */
  entrypoint?: string;
  /** 镜像名后面的参数 */
  command?: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface Container {
  name: string;
  hostPort: number;
}

export async function runContainer(options: RunContainerOptions): Promise<Container> {
  const name = `mll-${options.image.split(':')[0]}-${randomBytes(5).toString('hex')}`;
  const { root: envDir } = claimTempDir('docker');
  const envFile = join(envDir, 'env');
  writeFileSync(
    envFile,
    Object.entries(options.containerEnv ?? {})
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
    { mode: 0o600 },
  );
  const args = [
    'run',
    '--detach',
    '--rm',
    '--name',
    name,
    '--label',
    CONTAINER_LABEL,
    '--label',
    `${OWNER_LABEL}=${process.pid}`,
    '--label',
    `${HOST_LABEL}=${hostname()}`,
    // 只映射到本机回环地址的随机端口，局域网里的其他机器连不上
    '--publish',
    `127.0.0.1::${options.containerPort}`,
    '--env-file',
    envFile,
    ...(options.entrypoint === undefined ? [] : ['--entrypoint', options.entrypoint]),
    options.image,
    ...(options.command ?? []),
  ];
  let run: CommandResult;
  try {
    run = await runDocker(args, options.env, options.timeoutMs, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } finally {
    removeDir(envDir);
  }
  if (run.error !== undefined || run.code !== 0) {
    // docker 命令超时或被中止时，Docker 可能稍后才把容器建出来：按标签反复清理一阵
    await sweepOwnedContainers(options.env, run.error !== undefined ? 30_000 : 0);
    throw new Error(
      `docker run 没有成功：${run.error ?? (firstLine(run.stderr) || `退出码 ${run.code}`)}`,
    );
  }
  const port = await runDocker(['port', name, `${options.containerPort}/tcp`], options.env, 15_000);
  const hostPort = Number(/:(\d+)\s*$/m.exec(port.stdout)?.[1] ?? NaN);
  if (!Number.isInteger(hostPort)) {
    await removeOwnedContainers(options.env);
    throw new Error(
      `查不到容器 ${name} 映射出来的端口：${firstLine(port.stderr) || port.stdout.trim()}`,
    );
  }
  return { name, hostPort };
}

/** 这个看护进程起的所有容器（含还在创建中的）；返回删掉了几个 */
export async function removeOwnedContainers(env: NodeJS.ProcessEnv): Promise<number> {
  const list = await runDocker(
    ['ps', '--all', '--quiet', '--filter', `label=${OWNER_LABEL}=${process.pid}`],
    env,
    15_000,
  );
  const ids = list.stdout.split(/\s+/).filter((id) => id !== '');
  if (ids.length > 0) await runDocker(['rm', '--force', ...ids], env, 30_000);
  return ids.length;
}

/** 删掉本机上看护进程已经不在的容器：看护进程被 SIGKILL 时来不及删，容器会一直运行 */
export async function removeAbandonedContainers(env: NodeJS.ProcessEnv): Promise<number> {
  const list = await runDocker(
    [
      'ps',
      '--all',
      '--filter',
      `label=${HOST_LABEL}=${hostname()}`,
      '--format',
      `{{.ID}} {{.Label "${OWNER_LABEL}"}}`,
    ],
    env,
    15_000,
  );
  const ids = list.stdout
    .split('\n')
    .map((line) => line.trim().split(' '))
    .filter(([, pid]) => Number(pid) > 0 && isGone(Number(pid)))
    .map(([id = '']) => id);
  if (ids.length > 0) await runDocker(['rm', '--force', ...ids], env, 30_000);
  return ids.length;
}

/** 在 durationMs 内每 2 秒按标签清理一次，最后一次清理之后才返回 */
export async function sweepOwnedContainers(
  env: NodeJS.ProcessEnv,
  durationMs: number,
): Promise<void> {
  const deadline = Date.now() + durationMs;
  for (;;) {
    await removeOwnedContainers(env);
    if (Date.now() >= deadline) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

/**
 * 先向容器里的服务发 signal，最多等 waitMs 让它自己退出，再删除容器。
 * PostgreSQL 镜像的 docker stop 发的是 SIGINT（快速关闭），这里先发 SIGTERM（智能关闭），理由同本机实例。
 * 最后再按标签清理一遍，起过的容器一个不留。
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
  await runDocker(['rm', '--force', name], env, 30_000);
  await removeOwnedContainers(env);
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? '';
}
