import { spawnSync, type ChildProcess } from 'node:child_process';
import { spawn as crossSpawn } from 'cross-spawn';

const isWindows = process.platform === 'win32';

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface ManagedProcess {
  readonly child: ChildProcess;
  /** 进程退出（或启动失败）时兑现；启动失败时 code 为 null，error 为原因。 */
  readonly exited: Promise<ExitInfo & { error?: Error }>;
  /** 结束整棵进程树：先礼貌地请它退出，等一会儿还在就强制结束。 */
  kill(): Promise<void>;
}

export interface SpawnManagedOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** inherit：输出直接给终端；pipe：由调用方读取 stdout / stderr。 */
  output: 'inherit' | 'pipe';
}

const KILL_GRACE_MS = 3000;
const STDIO_DRAIN_MS = 1000;
const running = new Set<ManagedProcess>();
let interrupted = false;

/** 收到 Ctrl+C 或终止信号时标记：子进程随后被结束，命令不再把这当成示例或判题出错来报告。 */
export function markInterrupted(): void {
  interrupted = true;
}

export function isInterrupted(): boolean {
  return interrupted;
}

/**
 * 启动子进程，并能可靠地结束它和它启动的所有后代进程。
 *
 * - 不经过 shell，参数原样传给程序，路径里有空格、中文都没问题；Windows 上用 cross-spawn 处理 .cmd 和转义。
 * - macOS / Linux 上让子进程自成一个进程组（detached），结束时向整个组发信号：
 *   pnpm → vite、uv → python 这种多层进程，只杀最外层会留下占着端口的孙进程。
 * - 子进程不读终端输入（stdin 为 ignore）：后台进程组读终端会被系统挂起。
 */
export function spawnManaged(
  command: readonly string[],
  options: SpawnManagedOptions,
): ManagedProcess {
  const [file, ...args] = command;
  if (file === undefined) throw new Error('命令为空');

  const child = crossSpawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    detached: !isWindows,
    stdio: ['ignore', options.output, options.output],
    windowsHide: true,
  });

  let settled = false;
  const exited = new Promise<ExitInfo & { error?: Error }>((resolve) => {
    const finish = (info: ExitInfo & { error?: Error }) => {
      if (settled) return;
      settled = true;
      resolve(info);
    };
    child.once('error', (error) => finish({ code: null, signal: null, error }));
    child.once('exit', (code, signal) => {
      // 进程退出时，管道里可能还有没读完的输出，最后几行往往正是报错：等 stdio 关闭再算结束。
      // 孙进程还占着管道时 close 不会来，最多等一会儿
      const timer = setTimeout(() => finish({ code, signal }), STDIO_DRAIN_MS);
      child.once('close', () => {
        clearTimeout(timer);
        finish({ code, signal });
      });
    });
  });

  const managed: ManagedProcess = {
    child,
    exited,
    async kill() {
      await killTree(child, exited);
      running.delete(managed);
    },
  };
  // 组长退出后组里可能还有后代进程，所以退出时不从 running 移除，统一在 kill / killAll 时清理
  running.add(managed);
  return managed;
}

async function killTree(child: ChildProcess, exited: Promise<unknown>): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;

  if (isWindows) {
    // /T 结束整棵进程树；进程已经不在时 taskkill 会报错，忽略即可。
    // Windows 没有进程组：组长先退出后，它启动的孙进程已经不在这棵树上，taskkill 找不到，
    // 可能留下来继续占着端口
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    await exited;
    return;
  }

  // 即使组长已经退出，组里的后代仍可能活着，所以总是向整个进程组发信号（只在 macOS / Linux 上成立）
  if (!signalGroup(pid, 'SIGTERM')) return;
  const groupGone = await waitForGroupExit(pid, KILL_GRACE_MS);
  if (!groupGone) signalGroup(pid, 'SIGKILL');
  await exited;
}

/** 向进程组发信号；组里已经没有可结束的进程时返回 false。 */
function signalGroup(pgid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    // ESRCH：组里已经没有进程；EPERM：macOS 上组里只剩僵尸进程时也会这样报，同样当作已结束
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH' || code === 'EPERM') return false;
    throw error;
  }
}

async function waitForGroupExit(pgid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // 信号 0 不会真的发信号，只检查进程组里还有没有进程
    if (!signalGroup(pgid, 0)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

/** 结束本次命令启动的全部子进程，用于正常收尾和 Ctrl+C。 */
export async function killAll(): Promise<void> {
  await Promise.all([...running].map((managed) => managed.kill()));
}

/**
 * 进程退出前的兜底：同步向还登记着的进程组发 SIGKILL。
 * 正常路径都会先调用 killAll；这里只防止异常退出时留下孤儿进程。
 */
export function killAllSync(): void {
  for (const managed of running) {
    const pid = managed.child.pid;
    if (pid === undefined) continue;
    if (isWindows) {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      signalGroup(pid, 'SIGKILL');
    }
  }
  running.clear();
}

/** 只保留最后 maxBytes 字节的输出，避免判题输出太多占满内存。 */
export class OutputTail {
  private chunks: Buffer[] = [];
  private size = 0;
  private readonly maxBytes: number;

  constructor(maxBytes = 256 * 1024) {
    this.maxBytes = maxBytes;
  }

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size > this.maxBytes && this.chunks.length > 1) {
      this.size -= this.chunks.shift()!.length;
    }
  }

  toString(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}
