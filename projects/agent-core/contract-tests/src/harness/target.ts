import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, inject } from 'vitest';
// 不写成依赖：契约测试只借用这一个文件，仓库里一定有它
import {
  confirmOwner,
  diagnosePort,
  environmentProblem,
  freePort,
  PortTakenError,
  wrongPortNote,
} from '../../../../../packages/lesson-kit/src/ports/index.ts';
import {
  CrashWatch,
  describeExit,
  type ExitInfo,
} from '../../../../../packages/lesson-kit/src/crash/index.ts';
import { assertMatches, schemas } from './spec.ts';
import { describeStatus, parseBody } from './status.ts';

/** 由 global-setup.ts 提供 */
declare module 'vitest' {
  export interface ProvidedContext {
    mockLlmBaseUrl: string;
  }
}

/** 契约测试使用的两个调用方密钥，用来验证归属隔离。 */
export const KEY_A = 'contract-key-a';
export const KEY_B = 'contract-key-b';

export const isWindows = process.platform === 'win32';

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
/** 请服务退出后最多等多久；超过就强制结束。 */
const STOP_GRACE_MS = 5000;
/** 进程退出后最多再等多久，把输出读完。 */
const OUTPUT_GRACE_MS = 1000;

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
  /** 整个文件共用这个实例：它中途退出时，说明里写出当时正在判哪一条 */
  shared?: boolean;
}

export type { ExitInfo };

export interface Target {
  baseUrl: string;
  pid: number;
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
  /** 服务没等判题结束就自己退出了时，由它说明 */
  crash: CrashWatch;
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
  const failure = knownStartupFailure();
  if (failure !== undefined) throw new Error(failure);
  const config = readAgentCoreJson(targetDir());
  // 没指定数据文件时用一个临时目录，服务退出后删除
  const ownDir = options.dbPath === undefined ? createTempDir() : undefined;
  const dbPath = options.dbPath ?? join(ownDir ?? '', 'agent-core.db');

  // 端口由系统分配；并行启动的实例偶尔会撞上同一个端口，只有这种情况换个端口重试
  for (let attempt = 1; ; attempt += 1) {
    const port = await freePort();
    const target = launch(config, dbPath, port, options);
    try {
      await waitUntilReady(target, config);
      confirmOwner(port, target.pid);
      expectDbFileCreated(target);
      noteInRun('ready');
      if (ownDir !== undefined) void target.exited.then(() => removeQuietly(ownDir));
      return target;
    } catch (error) {
      await target.stop();
      const verdict =
        error instanceof PortTakenError ? 'taken' : await diagnosePort(port, target.logs());
      // 停下来以后再看，占着端口的程序可能刚好退出了：服务说的就是这个端口时也换一个再试
      const retry = verdict === 'taken' || (verdict === 'unused' && mentions(target, port));
      if (retry && attempt < 3) continue;
      if (ownDir !== undefined) removeQuietly(ownDir);
      if (verdict === 'taken') {
        environmentProblem(`要用的端口被别的程序占着，换了 ${attempt} 次都是这样：${port}`);
      }
      const reason = verdict === 'unused' ? wrongPortNote('服务', port) : (error as Error).message;
      const text =
        `被测服务没有就绪：${reason}\n` +
        `启动命令：${shownCommand(config.start)}（端口 ${port}）\n服务输出：\n${target.logs() || '（没有输出）'}`;
      if (Object.keys(options.env ?? {}).length === 0) {
        noteInRun(notesInRun('startup-failure') === 0 ? 'startup-failure' : REPEATED_FAILURE, text);
      }
      throw new Error(text, { cause: error });
    }
  }
}

/**
 * 只启动进程、不等它就绪，用于验证「启动失败」类的要求，如同一个数据文件不允许第二个实例。
 */
export async function spawnTarget(options: TargetOptions & { dbPath: string }): Promise<Target> {
  const config = readAgentCoreJson(targetDir());
  return launch(config, options.dbPath, await freePort(), options);
}

function mentions(target: Target, port: number): boolean {
  return new RegExp(`\\b${port}\\b`).test(target.logs());
}

const REPEATED_FAILURE = 'startup-failure-repeated';

/**
 * 默认配置启动失败过两次，而且本次运行还没有一个实例就绪过：后面的都会是同一个原因，直接用它，
 * 不再逐个启动、逐个等满就绪的时限。
 */
function knownStartupFailure(): string | undefined {
  return notesInRun('ready') === 0 ? readNote(REPEATED_FAILURE) : undefined;
}

/** 课程经 serve.mjs 启动服务（多存一份输出），给学习者看的是后面真正的启动命令，绝对路径只留文件名 */
function shownCommand(start: readonly string[]): string {
  const wrapper = start.findIndex((part) => basename(part) === 'serve.mjs');
  return start
    .slice(wrapper === -1 ? 0 : wrapper + 2)
    .map((part) => (isAbsolute(part) ? basename(part) : part))
    .join(' ');
}

/**
 * Java 默认的堆上限是电脑内存的四分之一，每个测试文件启动一个服务，出了内存泄漏会拖慢整台电脑。
 * agent-core.json 里自己写了 -Xmx 时排在后面，以它为准。
 */
export function javaLimits(command: string): string[] {
  return /^java(?:\.exe)?$/i.test(basename(command))
    ? ['-Xmx512m', '-XX:MaxMetaspaceSize=256m']
    : [];
}

function launch(
  config: AgentCoreJson,
  dbPath: string,
  port: number,
  { env: extraEnv = {}, shared = false }: TargetOptions,
): Target {
  const [command, ...rest] = config.start;
  if (command === undefined) throw new Error('agent-core.json 的 start 为空');
  const args = [...javaLimits(command), ...rest];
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
  let errors = '';
  // 一个汉字可能跨两块数据，由流来拼
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk;
    errors += chunk;
  });
  const exited = new Promise<ExitInfo>((resolveExit) => {
    // close 等输出都读完才触发，日志的最后一段（多半是出错原因）不会漏。
    // 后代进程还占着输出时它一直不来，所以退出后最多再等一会儿
    child.once('close', (code, signal) => resolveExit({ code, signal }));
    child.once('exit', (code, signal) => {
      setTimeout(() => resolveExit({ code, signal }), OUTPUT_GRACE_MS).unref();
    });
    child.once('error', (error) => {
      output += `无法启动「${command}」：${error.message}\n`;
      resolveExit({ code: null, signal: null });
    });
  });

  const crash = new CrashWatch({
    what: '服务',
    exited,
    stderr: () => errors,
    output: () => output,
    current: () => (shared ? expect.getState().currentTestName : undefined),
  });
  // 直接子进程退出时组里可能还有后代进程，所以登记一直保留到 stop() 确认整组结束为止
  const target = createTarget(
    child,
    `http://127.0.0.1:${port}`,
    dbPath,
    exited,
    crash,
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
  crash: CrashWatch,
  logs: () => string,
  onFullyStopped: () => void,
): Target {
  let hasExited = false;
  void exited.then(() => (hasExited = true));

  const kill = (signal: NodeJS.Signals) => {
    crash.expectExit();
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
    // 没启动起来时没有进程号，这时也等不到就绪
    pid: child.pid ?? 0,
    dbPath,
    exited,
    kill,
    logs,
    crash,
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
    if (exitInfo !== undefined) throw new Error(exitedEarly(exitInfo));
    let probe = await probeReady(url);
    if (probe === 'ok') {
      // 端口刚被别的实例占用时，探测可能打到那个实例上；稍等确认自己的进程还活着，再探测一次
      await sleep(100);
      if (exitInfo !== undefined) throw new Error(exitedEarly(exitInfo));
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
    `${timeoutMs} 毫秒内 ${url} 没有返回 200：你的服务还在运行，但没有开始监听环境变量 HOST、PORT 指定的地址。` +
      '常见的原因：端口写死了，或者没有读 PORT；开始监听之前卡住了，比如有停不下来的循环。' +
      '确实是启动慢时，在 agent-core.json 里调大 startupTimeoutMs',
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

function exitedEarly(info: ExitInfo): string {
  return `进程在就绪前退出（${describeExit(info)}）`;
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

/**
 * 运行器（cli.ts）给每次运行建一个目录，测试进程把启动的进程号写进去。
 * 测试被 Ctrl+C 中断、来不及执行清理时，运行器按这些记录结束残留的被测服务。
 */
function pidDir(): string | undefined {
  const dir = runDir();
  return dir === undefined ? undefined : join(dir, 'pids');
}

function runDir(): string | undefined {
  const dir = process.env.CONTRACT_RUN_DIR;
  return dir === undefined || !isAbsolute(dir) ? undefined : dir;
}

/** 记一件本次运行里发生过的事。测试文件各在自己的进程里运行，靠运行目录里的文件互相知道 */
export function noteInRun(name: string, text = ''): void {
  const dir = runDir();
  if (dir !== undefined && readNote(name) === undefined) writeFileSync(join(dir, name), text);
}

/** 名字以 prefix 开头的有几件 */
export function notesInRun(prefix: string): number {
  const dir = runDir();
  return dir === undefined ? 0 : readdirSync(dir).filter((name) => name.startsWith(prefix)).length;
}

function readNote(name: string): string | undefined {
  const dir = runDir();
  if (dir === undefined || !existsSync(join(dir, name))) return undefined;
  return readFileSync(join(dir, name), 'utf8');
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
