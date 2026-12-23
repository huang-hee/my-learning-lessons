// 运行器：改自 projects/agent-core/contract-tests/src/cli.ts。启动 Vitest，结束时按进程号兜底结束残留的被测网关。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const USAGE =
  '用法：node projects/realtime-gateway/contract-tests/src/cli.ts --target <实现目录> [--junit <报告文件>] [-- 其他 vitest 参数]';
const packageDir = fileURLToPath(new URL('..', import.meta.url));

const isWindows = process.platform === 'win32';

function parseCommandLine() {
  try {
    return parseArgs({
      options: {
        target: { type: 'string' },
        junit: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    });
  } catch (error) {
    // 不认识的选项给出用法说明，而不是一段堆栈
    console.error(`${(error as Error).message}\n${USAGE}`);
    process.exit(1);
  }
}

const { values, positionals } = parseCommandLine();

if (values.help === true || values.target === undefined) {
  console.log(USAGE);
  process.exit(values.help === true ? 0 : 1);
}

// 相对路径按当前目录解析
const baseDir = process.cwd();
const target = resolve(baseDir, values.target);
if (!existsSync(join(target, 'realtime-gateway.json'))) {
  console.error(`在 ${target} 下没有找到 realtime-gateway.json。\n${USAGE}`);
  process.exit(1);
}

// 钩子和用例的超时要盖得住被测服务的启动时间，否则学习者只看到「钩子超时」，看不到服务没就绪的原因
const startupTimeoutMs = readStartupTimeout(target);

// 本次运行的临时目录：被测服务的数据文件和进程号记录都放在这里，结束时整个删除
const runDir = mkdtempSync(join(tmpdir(), 'realtime-gateway-contract-run-'));
const pidDir = join(runDir, 'pids');
mkdirSync(pidDir);
const progressReporter = join(
  packageDir,
  '../../../packages/lesson-cli/src/progress/vitest-reporter.ts',
);
const reporterArgs =
  values.junit === undefined
    ? []
    : [
        '--reporter=default',
        '--reporter=junit',
        `--outputFile.junit=${resolve(baseDir, values.junit)}`,
        // 判题命令要边跑边记下结果，超时被强制结束时才有东西可以显示
        ...(process.env.MLL_JUDGE_PROGRESS === undefined ? [] : [`--reporter=${progressReporter}`]),
      ];

const vitest = spawn(
  process.execPath,
  [join(packageDir, 'node_modules/vitest/vitest.mjs'), 'run', ...reporterArgs, ...positionals],
  {
    cwd: packageDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      CONTRACT_TARGET: target,
      CONTRACT_RUN_DIR: runDir,
      CONTRACT_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
    },
  },
);

/**
 * 结束测试启动、但还没退出的被测服务。
 * 被测服务在独立的进程组里，终端的 Ctrl+C 不会传到它们，必须在这里按记录逐个结束。
 */
async function killLeftovers(): Promise<void> {
  if (!existsSync(runDir)) return;
  for (const name of readdirSync(pidDir)) {
    if (isWindows) {
      spawnSync('taskkill', ['/pid', name, '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      continue;
    }
    try {
      process.kill(-Number(name), 'SIGKILL');
    } catch {
      // 已经退出
    }
  }
  // 等这些进程组真正结束（最多 2 秒），再删数据目录：进程还在时文件可能仍被占用
  const deadline = Date.now() + 2000;
  while (
    !isWindows &&
    Date.now() < deadline &&
    readdirSync(pidDir).some((name) => groupAlive(Number(name)))
  ) {
    await sleep(50);
  }
  try {
    rmSync(runDir, { recursive: true, force: true });
  } catch {
    // Windows 上文件可能短暂被占用，留在系统临时目录里由系统清理
  }
}

function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return !(code === 'ESRCH' || code === 'EPERM');
  }
}

let interrupted: NodeJS.Signals | undefined;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    interrupted = signal;
    vitest.kill(signal);
    // vitest 没在 5 秒内退出就强制结束，保证命令一定能退出
    setTimeout(() => vitest.kill('SIGKILL'), 5000).unref();
  });
}

vitest.on('exit', (code) => {
  void killLeftovers().finally(() => {
    if (interrupted !== undefined) process.exit(interrupted === 'SIGINT' ? 130 : 143);
    process.exit(code ?? 1);
  });
});

function readStartupTimeout(dir: string): number {
  try {
    const config = JSON.parse(readFileSync(join(dir, 'realtime-gateway.json'), 'utf8')) as {
      startupTimeoutMs?: unknown;
    };
    return typeof config.startupTimeoutMs === 'number' ? config.startupTimeoutMs : 15_000;
  } catch {
    // 格式问题由测试里的 realtime-gateway.json 校验报告，这里先用默认值
    return 15_000;
  }
}
