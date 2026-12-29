import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

export interface RunResult {
  /** 正常结束时是退出码，被信号结束或到时限时为 null */
  code: number | null;
  output: string;
  timedOut: boolean;
  /** 这条命令最多跑多久 */
  limitMs: number;
  /** 等到了 until 指定的文字 */
  matched: boolean;
}

/** 判题工具自己的变量不带给作品，免得它在这里能跑、换个地方就不行 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(VITEST|LESSON_|NODE_ENV$|NODE_OPTIONS$|FORCE_COLOR$|npm_)/.test(name)) delete env[name];
  }
  // npm 启动时会顺便查有没有新版本，判题不联网
  env['NO_UPDATE_NOTIFIER'] = '1';
  return env;
}

/** 命令经过 shell 启动，要连同它启动的进程一起结束 */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    // 整组进程都已经退出
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/** 作品里的一条命令最多跑多久 */
const COMMAND_LIMIT_MS = 10_000;

/** 在 cwd 里运行一条命令。给了 until 时，输出里一出现这段文字就算完成，不等它退出 */
export function runCommand(
  command: string,
  cwd: string,
  { until, timeoutMs = COMMAND_LIMIT_MS }: { until?: string; timeoutMs?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      env: cleanEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    const finish = (result: Pick<RunResult, 'code' | 'timedOut' | 'matched'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killTree(child);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ ...result, limitMs: timeoutMs, output: stripVTControlCharacters(output).trim() });
    };
    const timer = setTimeout(() => {
      finish({ code: null, timedOut: true, matched: false });
    }, timeoutMs);
    const collect = (chunk: string) => {
      output += chunk;
      if (until !== undefined && output.includes(until)) {
        finish({ code: null, timedOut: false, matched: true });
      }
    };
    child.stdout.setEncoding('utf8').on('data', collect);
    child.stderr.setEncoding('utf8').on('data', collect);
    child.on('error', (error) => {
      output += error.message;
      finish({ code: null, timedOut: false, matched: false });
    });
    child.on('close', (code) => finish({ code, timedOut: false, matched: false }));
  });
}

/** 说明里引用的输出：最后几行，太长的截掉 */
export function tail(output: string, lines = 6): string {
  if (output === '') return '没有任何输出';
  const text = output.split('\n').slice(-lines).join('\n');
  return text.length > 600 ? `…${text.slice(-600)}` : text;
}
