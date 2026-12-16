// 安全地运行一个外部命令：不经过 shell，有时间上限、输出上限，结束时连同它开出的子孙进程一起清理。
// 后面让 Agent 运行代码时就从这里起步；真正的隔离（沙箱）在第 4 阶段和第 10 阶段讲。

import { exec } from 'node:child_process';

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

// region starter
// 起始版本：拼成一行命令交给 shell 执行。没有时间上限、输出上限，参数里的特殊字符会被 shell 解释
export function runCommand(
  file: string,
  args: readonly string[],
  options: RunCommandOptions,
): Promise<CommandResult> {
  void options;
  return new Promise((resolve) => {
    exec(`${file} ${args.join(' ')}`, (error, stdout, stderr) => {
      resolve({
        exitCode: error ? (typeof error.code === 'number' ? error.code : null) : 0,
        signalName: error?.signal ?? null,
        stdout,
        stderr,
        timedOut: false,
        aborted: false,
        truncated: false,
      });
    });
  });
}
// endregion starter
