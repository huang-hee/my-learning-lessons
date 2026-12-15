import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inject } from 'vitest';
import { assertMatches, schemas } from './spec.ts';
import { describeStatus, parseBody } from './status.ts';

/** 契约测试使用的两个调用方密钥，用来验证归属隔离。 */
export const KEY_A = 'contract-key-a';
export const KEY_B = 'contract-key-b';

export const isWindows = process.platform === 'win32';

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
/** 请服务退出后最多等多久；超过就强制结束。 */
const STOP_GRACE_MS = 5000;

interface AgentCoreJson {
  name: string;
  start: string[];
  cwd?: string;
  readyPath: string;
  startupTimeoutMs?: number;
}

export interface TargetOptions {
  /** 覆盖默认环境变量，如较短的心跳、超时。 */
  env?: Record<string, string>;
  /** 指定数据文件，重启测试用同一个文件启动第二个实例。 */
  dbPath?: string;
}

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface Target {
  baseUrl: string;
  dbPath: string;
  exited: Promise<ExitInfo>;
  /**
   * 给服务进程发信号：macOS / Linux 上发给整个进程组，包装命令启动的子进程也能收到。
   * Windows 没有这些信号，一律强制结束整棵进程树。
   */
  kill(signal: NodeJS.Signals): void;
  /** 先请服务退出，等不到就强制结束；等待有上限，不会卡住测试。 */
  stop(): Promise<void>;
  logs(): string;
}

const running = new Set<Target>();

// 测试进程异常退出时兜底：同步结束还活着的被测服务，不留下占端口的进程
process.on('exit', () => {
  for (const target of running) target.kill('SIGKILL');
});

export function targetDir(): string {
  const dir = process.env.CONTRACT_TARGET;
  if (dir === undefined || dir === '') {
    throw new Error('没有指定被测实现。请用 pnpm contract --target <实现目录> 运行契约测试');
  }
  return dir;
}

export function readAgentCoreJson(dir: string): AgentCoreJson {
  const path = join(dir, 'agent-core.json');
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 ${path}：${String(error)}`, { cause: error });
  }
  assertMatches(schemas.agentCoreJson, value, 'agent-core.json ');
  return value as AgentCoreJson;
}

/** 等待被测服务就绪的上限，取 agent-core.json 的 startupTimeoutMs。 */
export function startupTimeoutMs(): number {
  return readAgentCoreJson(targetDir()).startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
}

/** 在用例里启动、重启实例的测试需要的超时：两次启动加两次退出，再留出用例本身的时间。 */
export function restartTestTimeout(): number {
  return startupTimeoutMs() * 2 + STOP_GRACE_MS * 4 + 20_000;
}

/** 按被测目录的 agent-core.json 启动一个被测服务实例，等它就绪后返回。 */
export async function startTarget(options: TargetOptions = {}): Promise<Target> {
  const config = readAgentCoreJson(targetDir());
  // 没指定数据文件时用一个临时目录，服务退出后删除
  const ownDir = options.dbPath === undefined ? createTempDir() : undefined;
  const dbPath = options.dbPath ?? join(ownDir ?? '', 'agent-core.db');

  // 端口由系统分配；并行启动的实例偶尔会撞上同一个端口，只有这种情况换个端口重试
  for (let attempt = 1; ; attempt += 1) {
    const port = await freePort();
    const target = launch(config, dbPath, port, options.env ?? {});
    try {
      await waitUntilReady(target, config);
      expectDbFileCreated(target);
      if (ownDir !== undefined) void target.exited.then(() => removeQuietly(ownDir));
      return target;
    } catch (error) {
      await target.stop();
      const portTaken = await isPortListening(port);
      if (portTaken && attempt < 3) continue;
      if (ownDir !== undefined) removeQuietly(ownDir);
      throw new Error(
        `被测服务没有就绪：${(error as Error).message}\n` +
          `启动命令：${config.start.join(' ')}（端口 ${port}）\n服务输出：\n${target.logs() || '（没有输出）'}`,
        { cause: error },
      );
    }
  }
}

/**
 * 只启动进程、不等它就绪，用于验证「启动失败」类的要求，如同一个数据文件不允许第二个实例。
 */
export async function spawnTarget(options: TargetOptions & { dbPath: string }): Promise<Target> {
  const config = readAgentCoreJson(targetDir());
  return launch(config, options.dbPath, await freePort(), options.env ?? {});
}

function launch(
  config: AgentCoreJson,
  dbPath: string,
  port: number,
  extraEnv: Record<string, string>,
): Target {
  const [command, ...args] = config.start;
  if (command === undefined) throw new Error('agent-core.json 的 start 为空');
  const cwd = resolve(targetDir(), config.cwd ?? '.');

  const child = spawn(command, args, {
    cwd,
    // macOS / Linux 上放进独立的进程组，结束时连同包装命令启动的子进程一起结束；
    // Windows 没有进程组信号，改用 taskkill 结束进程树，detached 反而会弹出控制台窗口
    detached: !isWindows,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...inheritedEnv(),
      HOST: '127.0.0.1',
      PORT: String(port),
      API_KEYS: `${KEY_A},${KEY_B}`,
      DB_PATH: dbPath,
      LLM_BASE_URL: inject('mockLlmBaseUrl'),
      LLM_MODEL: 'mock',
      // 不把开发者本机配置的真实模型密钥带进测试
      LLM_API_KEY: '',
      HEARTBEAT_MS: '15000',
      TOOL_TIMEOUT_MS: '10000',
      LLM_TIMEOUT_MS: '30000',
      CORS_ORIGINS: '',
      ...extraEnv,
    },
  });

  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<ExitInfo>((resolveExit) => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
    child.once('error', (error) => {
      output += `无法启动「${command}」：${error.message}\n`;
      resolveExit({ code: null, signal: null });
    });
  });

  // 直接子进程退出时组里可能还有后代进程，所以登记一直保留到 stop() 确认整组结束为止
  const target = createTarget(
    child,
    `http://127.0.0.1:${port}`,
    dbPath,
    exited,
    () => output,
    () => {
      running.delete(target);
      unregisterPid(child.pid);
    },
  );
  running.add(target);
  registerPid(child.pid);
  return target;
}

/**
 * 被测服务只拿到契约测试给它的配置：测试框架自己的变量（NODE_ENV=test、VITEST_* 等）
 * 和开发者终端里设置的服务配置都不传下去，否则实现的行为会随运行环境变化。
 */
function inheritedEnv(): NodeJS.ProcessEnv {
  // 代理变量也不传：被测服务请求本机的模拟模型时，不能被代理到别处
  const blocked =
    /^(NODE_ENV|TEST|MODE|VITEST.*|CONTRACT_.*|TINYPOOL.*|HOST|PORT|DB_PATH|API_KEYS|CORS_ORIGINS|LLM_.*|HEARTBEAT_MS|TOOL_TIMEOUT_MS|(HTTPS?|ALL|NO)_PROXY)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !blocked.test(name)));
}

function createTarget(
  child: ChildProcess,
  baseUrl: string,
  dbPath: string,
  exited: Promise<ExitInfo>,
  logs: () => string,
  onFullyStopped: () => void,
): Target {
  let hasExited = false;
  void exited.then(() => (hasExited = true));

  const kill = (signal: NodeJS.Signals) => {
    if (child.pid === undefined) return;
    if (isWindows) {
      if (hasExited) return;
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return;
    }
    // 即使直接子进程已经退出，组里的后代仍可能活着，所以总是向整个进程组发信号
    try {
      process.kill(-child.pid, signal);
    } catch {
      // 组里已经没有进程
    }
  };

  /**
   * 等到进程「全部」结束：包装命令（如 pnpm start）可能先退出，服务进程还在，
   * 这时它仍占着端口和数据文件，下一个实例会启动失败。所以除了等直接子进程，还要等整个进程组。
   */
  const stoppedWithin = async (ms: number): Promise<boolean> => {
    const deadline = Date.now() + ms;
    const leaderGone = await Promise.race([exited.then(() => true), sleep(ms).then(() => false)]);
    if (!leaderGone) return false;
    while (child.pid !== undefined && groupAlive(child.pid)) {
      if (Date.now() > deadline) return false;
      await sleep(50);
    }
    return true;
  };

  return {
    baseUrl,
    dbPath,
    exited,
    kill,
    logs,
    async stop() {
      kill('SIGTERM');
      let stopped = await stoppedWithin(STOP_GRACE_MS);
      if (!stopped) {
        kill('SIGKILL');
        // 强制结束后仍等不到退出时不再等，避免卡住整个测试；残留进程由运行器按进程号兜底结束
        stopped = await stoppedWithin(STOP_GRACE_MS);
      }
      if (stopped) onFullyStopped();
    },
  };
}

async function waitUntilReady(target: Target, config: AgentCoreJson) {
  const timeoutMs = config.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const url = `${target.baseUrl}${config.readyPath}`;
  let exitInfo: ExitInfo | undefined;
  void target.exited.then((info) => (exitInfo = info));

  const deadline = Date.now() + timeoutMs;
  // 最后一次探测得到的非 200 响应：服务已经在监听、只是就绪接口没返回 200 时，说明里带上它
  let lastResponse: string | undefined;
  while (Date.now() < deadline) {
    if (exitInfo !== undefined) throw new Error(describeExit(exitInfo));
    let probe = await probeReady(url);
    if (probe === 'ok') {
      // 端口刚被别的实例占用时，探测可能打到那个实例上；稍等确认自己的进程还活着，再探测一次
      await sleep(100);
      if (exitInfo !== undefined) throw new Error(describeExit(exitInfo));
      probe = await probeReady(url);
      if (probe === 'ok') return;
    }
    if (probe !== undefined && probe !== 'ok') lastResponse = probe;
    await sleep(50);
  }
  if (lastResponse !== undefined) {
    throw new Error(`${timeoutMs} 毫秒内 ${url} 没有返回 200，最后一次${lastResponse}`);
  }
  throw new Error(
    `${timeoutMs} 毫秒内 ${url} 没有返回 200。先确认服务按环境变量 HOST、PORT 监听（契约测试给的是 ` +
      `HOST=127.0.0.1 和随机端口）；确实是冷启动慢时，再在 agent-core.json 里调大 startupTimeoutMs`,
  );
}

/** 探测就绪接口：返回 'ok'；连不上时返回 undefined；返回了别的状态码时返回说明。 */
async function probeReady(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    if (response.status === 200) {
      await response.body?.cancel();
      return 'ok';
    }
    const detail = describeStatus(200, response.status, parseBody(await response.text()));
    return response.status === 501 ? `：${detail}` : `探测${detail}`;
  } catch {
    return undefined;
  }
}

function describeExit(info: ExitInfo): string {
  return `进程在就绪前退出（退出码 ${info.code ?? '无'}，信号 ${info.signal ?? '无'}）`;
}

/** 规格要求就绪时 DB_PATH 指定的文件已经存在：没用这个位置的实现，并行实例会共用一个库，出错原因很难看懂。 */
function expectDbFileCreated(target: Target): void {
  if (existsSync(target.dbPath)) return;
  throw new Error(
    `没有在 DB_PATH 指定的位置创建数据文件：${target.dbPath}。` +
      '规格要求服务就绪时这个文件已经存在，请检查是否读取了环境变量 DB_PATH',
  );
}

/** 进程组里还有没有进程；Windows 没有进程组，直接子进程退出就算结束（taskkill /T 已结束整棵树）。 */
function groupAlive(pgid: number): boolean {
  if (isWindows) return false;
  try {
    // 信号 0 不真的发信号，只检查进程组里还有没有进程
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    // ESRCH：组里没有进程了；EPERM：macOS 上组里只剩僵尸进程时也会这样报，同样当作已结束
    const code = (error as NodeJS.ErrnoException).code;
    return !(code === 'ESRCH' || code === 'EPERM');
  }
}

/** 删除临时目录；Windows 上文件可能短暂被占用（EBUSY），删不掉时留给运行器结束时统一清理。 */
function removeQuietly(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // 运行器会删除整个运行目录
  }
}

/** 测试自己管理的临时目录（如重启测试要在两个实例间共用数据文件），用完由调用方删除。 */
export function createTempDir(): string {
  // 由运行器启动时放进本次运行的目录，测试被中断来不及清理时由运行器统一删除
  return mkdtempSync(join(process.env.CONTRACT_RUN_DIR ?? tmpdir(), 'agent-core-contract-'));
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

/** 被测服务退出后，这个端口上还有程序在监听，说明是端口被别人占了，可以换端口重试。 */
function isPortListening(port: number): Promise<boolean> {
  return new Promise((resolveListening) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolveListening(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolveListening(false);
    });
    socket.once('error', () => resolveListening(false));
  });
}

/**
 * 运行器（cli.ts）给每次运行建一个目录，测试进程把启动的进程号写进去。
 * 测试被 Ctrl+C 中断、来不及执行清理时，运行器按这些记录结束残留的被测服务。
 */
function pidDir(): string | undefined {
  const dir = process.env.CONTRACT_RUN_DIR;
  return dir === undefined || !isAbsolute(dir) ? undefined : join(dir, 'pids');
}

function registerPid(pid: number | undefined): void {
  const dir = pidDir();
  if (pid === undefined || dir === undefined) return;
  writeFileSync(join(dir, String(pid)), '');
}

function unregisterPid(pid: number | undefined): void {
  const dir = pidDir();
  if (pid === undefined || dir === undefined) return;
  rmSync(join(dir, String(pid)), { force: true });
}
