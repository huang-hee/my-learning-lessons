import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  pullImage,
  imagePresent,
  removeOwnedContainers,
  runContainer,
  type Container,
  type RunContainerOptions,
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
  /** 启动期间收到结束信号时中止：等就绪的循环、docker 命令都尽快停下，已经起来的部分照常清理 */
  signal: AbortSignal;
}

/** 启动期间被中止（看护进程收到了结束信号），不是启动失败 */
export class StartAborted extends Error {
  constructor() {
    super('启动期间收到结束信号，已停止启动');
    this.name = 'StartAborted';
  }
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new StartAborted();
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
  /** 进程是被信号结束的（含被别人 kill -9），而不是自己正常退出 */
  killedBySignal(): boolean;
  /**
   * 依次发出各个信号，每个等到给定的毫秒数，还没退出就发下一个；都没用时先结束它的子进程再强制结束它。
   * 返回是否用到了强制结束（SIGKILL）。如 [['SIGTERM', 1500], ['SIGINT', 5000]]
   */
  stop(steps: readonly (readonly [NodeJS.Signals, number])[]): Promise<boolean>;
}

/** 列出某个进程的直接子进程（macOS、Linux 用 ps；拿不到时返回空） */
export function childPids(pid: number): number[] {
  if (process.platform === 'win32') return [];
  const result = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  if (result.status !== 0) return [];
  return result.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([child, parent]) => parent === pid && Number.isInteger(child))
    .map(([child]) => child!);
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
    killedBySignal: () => child.signalCode !== null,
    async stop(steps) {
      for (const [signal, waitMs] of steps) {
        if (!isRunning()) break;
        child.kill(signal);
        await Promise.race([exited, delay(waitMs)]);
      }
      if (!isRunning()) return false;
      // 子进程（如 PostgreSQL 的各个后端进程）先结束，免得主进程没了它们还占着共享内存
      for (const pid of childPids(child.pid!)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // 已经不在了
        }
      }
      child.kill('SIGKILL');
      await Promise.race([exited, delay(5000)]);
      return true;
    },
  };
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 反复尝试 probe 直到成功。服务进程提前退出、超时、被中止都抛错。
 * 返回 probe 的结果（版本号等）。
 */
export async function waitReady<T>(
  probe: () => Promise<T>,
  options: { timeoutMs: number; died?: Promise<string>; what: string; signal: AbortSignal },
): Promise<T> {
  const deadline = Date.now() + options.timeoutMs;
  let exitReason: string | undefined;
  void options.died?.then((reason) => {
    exitReason = reason;
  });
  let lastError = '';
  while (Date.now() < deadline) {
    throwIfAborted(options.signal);
    if (exitReason !== undefined) throw new Error(`${options.what}在就绪前退出了（${exitReason}）`);
    try {
      return await probe();
    } catch (error) {
      if (error instanceof NotOurInstance) throw error;
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(50);
  }
  throw new Error(
    `${options.what}在 ${options.timeoutMs / 1000} 秒内没有就绪${lastError === '' ? '' : `（最后一次连接：${lastError}）`}`,
  );
}

/** 连上的不是自己起的实例（端口在查到和监听之间被别的程序占了） */
export class NotOurInstance extends Error {}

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

/** 起一个临时容器并等它就绪；失败、被中止时容器一并删掉 */
export async function startContainer(
  spec: ServiceSpec,
  ctx: StartContext,
  options: Pick<RunContainerOptions, 'containerEnv' | 'command' | 'entrypoint'>,
  probe: (port: number) => Promise<string>,
): Promise<{ container: Container; version: string }> {
  if (!(await imagePresent(spec.dockerImage, ctx.env))) {
    // 一般已经由课程命令在判题之前下载好；直接运行判题时才会走到这里
    await pullImage(spec, ctx.env, { note: (text) => ctx.note(text), signal: ctx.signal });
  }
  throwIfAborted(ctx.signal);
  const container = await runContainer({
    image: spec.dockerImage,
    containerPort: spec.containerPort,
    ...options,
    env: ctx.env,
    timeoutMs: 60_000,
    signal: ctx.signal,
  });
  try {
    const version = await waitReady(() => probe(container.hostPort), {
      timeoutMs: ctx.startupTimeoutMs,
      what: `容器 ${container.name}`,
      signal: ctx.signal,
    });
    return { container, version };
  } catch (error) {
    await removeOwnedContainers(ctx.env);
    throw error;
  }
}
