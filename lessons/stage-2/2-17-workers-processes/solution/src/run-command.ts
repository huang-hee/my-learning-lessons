// 安全地运行一个外部命令：不经过 shell，有时间上限、输出上限，结束时连同它开出的子孙进程一起清理。
// 后面让 Agent 运行代码时就从这里起步；真正的隔离（沙箱）在第 4 阶段和第 10 阶段讲。

// region imports
import { spawn, type ChildProcess } from 'node:child_process';
// endregion imports

// region types
export interface RunCommandOptions {
  /** 最多运行多少毫秒，到时连同子孙进程一起结束 */
  timeoutMs: number;
  /** 标准输出和标准错误合计最多收多少字节，超过就停止收集并结束命令 */
  maxOutputBytes: number;
  /** 取消：效果和超时一样，只是原因不同 */
  signal?: AbortSignal;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface CommandResult {
  /** 正常退出时的退出码；被信号结束时为 null */
  exitCode: number | null;
  /** 结束它的信号，如 'SIGKILL'；正常退出时为 null */
  signalName: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  /** 输出超过上限，后面的没有收集 */
  truncated: boolean;
}
// endregion types

// region kill-tree
/**
 * 结束命令和它开出的所有子孙进程。
 * macOS、Linux：命令以 detached 启动，自己是一个新进程组的组长，给负的进程号发信号就是发给整个组。
 * Windows：用系统自带的 taskkill /T /F 结束整棵进程树（按微软文档写，没有在 Windows 上实测）。
 */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL'); // SIGKILL 不能被忽略，不给命令拖延的机会
  } catch {
    // 整个组都已经结束了
  }
}
// endregion kill-tree

// region open
export function runCommand(
  file: string,
  args: readonly string[],
  { timeoutMs, maxOutputBytes, signal, cwd, env }: RunCommandOptions,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    // endregion open
    // region spawn
    // 不经过 shell：args 里的每一项原样成为命令的一个参数，分号、$()、引号都没有特殊含义
    const child = spawn(file, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32', // 新的进程组，方便整组结束
      windowsHide: true,
    });
    // endregion spawn

    // region output
    const chunks = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    let received = 0;
    let truncated = false;
    const collect = (name: 'stdout' | 'stderr') => (chunk: Buffer) => {
      if (truncated) return;
      const room = maxOutputBytes - received;
      if (chunk.length > room) {
        chunks[name].push(chunk.subarray(0, room));
        received = maxOutputBytes;
        truncated = true;
        killTree(child); // 输出没完没了：不再等它，直接结束
        return;
      }
      chunks[name].push(chunk);
      received += chunk.length;
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    // endregion output

    // region limits
    let timedOut = false;
    let aborted = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    // endregion limits

    // region finish
    child.on('error', (error) => {
      // 命令没能启动（比如文件不存在）
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    let drain: NodeJS.Timeout | undefined;
    child.on('exit', () => {
      // 命令退出了（自己退出、超时、取消都一样）：留在组里的子孙进程一并清理，否则它们拿着输出管道，close 一直等不到
      killTree(child);
      // 离开了进程组的孙进程清理不到。它还拿着输出管道时，限时等一会儿，到时间自己关掉管道，close 随后就来
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 500);
    });
    child.on('close', (exitCode, signalName) => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        signalName,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
        timedOut,
        aborted,
        truncated,
      });
    });
    // endregion finish
    // region end
  });
}
// endregion end
