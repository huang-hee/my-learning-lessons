import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  imagePresent,
  removeContainer,
  runContainer,
  runDocker,
  type Container,
} from './docker.ts';
import type { ServiceSource, ServiceSpec } from './shared.ts';

/**
 * 看护进程里起好的一个服务。PostgreSQL 和 Redis 的各种来源都实现成这个样子，
 * 由 cli.ts 统一负责输出地址、处理请求和收尾。
 */
export interface RunningService {
  /** 给使用者的连接地址：PostgreSQL 指向一个只给本次用的库，Redis 指向一个只给本次用的编号库或实例 */
  url: string;
  source: ServiceSource;
  version: string;
  /** 给人看的来源说明，如程序路径、镜像名、外部地址（密码已隐去） */
  detail: string;
  /** 服务意外退出时兑现，值是原因；外部地址没有这一项 */
  died?: Promise<string>;
  /** 处理使用者通过标准输入发来的请求，返回要回给它的字段 */
  handle(op: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** 收尾：停服务、删容器、删临时目录或删库。可以重复调用 */
  close(): Promise<void>;
}

export interface StartContext {
  env: NodeJS.ProcessEnv;
  startupTimeoutMs: number;
  /** 给使用者看的进度说明（写到标准错误），如正在下载镜像 */
  note(text: string): void;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** 删临时目录。Windows 上文件句柄可能稍晚才释放，带重试 */
export function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    process.stderr.write(
      `没能删除临时目录 ${dir}：${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}

/** 由看护进程启动的服务进程，输出只保留最后一段，用于报错 */
export interface ServerProcess {
  child: ChildProcess;
  output(): string;
  exited: Promise<string>;
  /**
   * 依次发出各个信号，每个等到给定的毫秒数，还没退出就发下一个；最后强制结束。等到真正退出。
   * 如 [['SIGTERM', 1500], ['SIGINT', 5000]]
   */
  stop(steps: readonly (readonly [NodeJS.Signals, number])[]): Promise<void>;
}

export function spawnServer(
  program: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): ServerProcess {
  const child = spawn(program, [...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString('utf8')).slice(-8000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const exited = new Promise<string>((resolve) => {
    child.once('error', (error) => resolve(`无法运行 ${program}：${error.message}`));
    child.once('exit', (code, signal) =>
      resolve(signal === null ? `退出码 ${code ?? '无'}` : `被信号 ${signal} 结束`),
    );
  });
  const isRunning = () =>
    child.exitCode === null && child.signalCode === null && child.pid !== undefined;
  return {
    child,
    output: () => output,
    exited,
    async stop(steps) {
      for (const [signal, waitMs] of steps) {
        if (!isRunning()) break;
        child.kill(signal);
        await Promise.race([exited, delay(waitMs)]);
      }
      if (isRunning()) child.kill('SIGKILL');
      await Promise.race([exited, delay(5000)]);
    },
  };
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 反复尝试 probe 直到成功。服务进程提前退出、超时都抛错。
 * 返回 probe 的结果（版本号）。
 */
export async function waitReady<T>(
  probe: () => Promise<T>,
  options: { timeoutMs: number; died?: Promise<string>; what: string },
): Promise<T> {
  const deadline = Date.now() + options.timeoutMs;
  let exitReason: string | undefined;
  void options.died?.then((reason) => {
    exitReason = reason;
  });
  let lastError = '';
  while (Date.now() < deadline) {
    if (exitReason !== undefined) throw new Error(`${options.what}在就绪前退出了（${exitReason}）`);
    try {
      return await probe();
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(50);
  }
  throw new Error(
    `${options.what}在 ${options.timeoutMs / 1000} 秒内没有就绪${lastError === '' ? '' : `（最后一次连接：${lastError}）`}`,
  );
}

/** 端口在查到和服务监听之间被别的程序抢走时，服务会这样报错 */
export const PORT_TAKEN =
  /Address already in use|could not bind|could not create any TCP\/IP sockets|EADDRINUSE/i;

export class PortTakenError extends Error {}

/** 本地实例：端口被抢时换个端口重试，最多 3 次 */
export async function withPortRetry<T>(start: (port: number) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await start(await freePort());
    } catch (error) {
      if (!(error instanceof PortTakenError) || attempt >= 3) throw error;
    }
  }
}

/** 起一个临时容器并等它就绪；失败时容器一并删掉 */
export async function startContainer(
  spec: ServiceSpec,
  ctx: StartContext,
  options: { containerEnv?: Record<string, string>; command?: readonly string[] },
  probe: (port: number) => Promise<string>,
): Promise<{ container: Container; version: string }> {
  if (!(await imagePresent(spec.dockerImage, ctx.env))) {
    ctx.note(`第一次使用，正在下载镜像 ${spec.dockerImage}（${spec.imageSize}）……`);
    const pull = await runDocker(['pull', spec.dockerImage], ctx.env, 10 * 60_000);
    if (pull.error !== undefined || pull.code !== 0) {
      throw new Error(
        `下载镜像 ${spec.dockerImage} 没有成功：${pull.error ?? (pull.stderr.trim().split('\n').at(-1) || `退出码 ${pull.code}`)}`,
      );
    }
  }
  const container = await runContainer({
    image: spec.dockerImage,
    containerPort: spec.containerPort,
    ...(options.containerEnv === undefined ? {} : { containerEnv: options.containerEnv }),
    ...(options.command === undefined ? {} : { command: options.command }),
    env: ctx.env,
    timeoutMs: 60_000,
  });
  try {
    const version = await waitReady(() => probe(container.hostPort), {
      timeoutMs: ctx.startupTimeoutMs,
      what: `容器 ${container.name}`,
    });
    return { container, version };
  } catch (error) {
    await removeContainer(container.name, ctx.env);
    throw error;
  }
}
