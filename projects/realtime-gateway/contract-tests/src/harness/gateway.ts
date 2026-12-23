// 启动被测网关：改自 projects/agent-core/contract-tests/src/harness/target.ts。
// 按 realtime-gateway.json 启动，进程放进独立的进程组，随机端口，只传判题给的环境变量。
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, onTestFinished } from 'vitest';
import {
  CrashWatch,
  describeExit,
  type ExitInfo,
} from '../../../../../packages/lesson-kit/src/crash/index.ts';
import {
  confirmOwner,
  diagnosePort,
  environmentProblem,
  freePort,
  PortTakenError,
  wrongPortNote,
} from '../../../../../packages/lesson-kit/src/ports/index.ts';
import { schemas, violation } from './spec.ts';

/** 判题用的两个密钥：KEY_A 是假 Agent 服务认的那个，KEY_B 用来检查不同密钥互不共用 */
export const KEY_A = 'contract-key-a';
export const KEY_B = 'contract-key-b';

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
const STOP_GRACE_MS = 5000;
/** 进程退出后最多再等多久，把输出读完 */
const OUTPUT_GRACE_MS = 1000;

interface GatewayJson {
  name: string;
  start: string[];
  cwd?: string;
  readyPath: string;
  startupTimeoutMs?: number;
}

export type { ExitInfo };

export interface Gateway {
  readonly url: string;
  readonly wsUrl: string;
  /** 没启动起来时没有 */
  readonly pid: number | undefined;
  readonly exited: Promise<ExitInfo>;
  signal(signal: NodeJS.Signals): void;
  stop(): Promise<void>;
  logs(): string;
  /** 网关没等判题结束就自己退出了时，由它说明 */
  crash: CrashWatch;
}

const running = new Set<Gateway>();
process.on('exit', () => {
  for (const gateway of running) gateway.signal('SIGKILL');
});

export function targetDir(): string {
  const dir = process.env['CONTRACT_TARGET'];
  if (dir === undefined || dir === '') {
    throw new Error(
      '没有指定被测实现。请用 node projects/realtime-gateway/contract-tests/src/cli.ts --target <实现目录> 运行',
    );
  }
  return dir;
}

function readGatewayJson(): GatewayJson {
  const path = join(targetDir(), 'realtime-gateway.json');
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 ${path}：${String(error)}`, { cause: error });
  }
  const problem = violation(schemas.gatewayJson, value);
  if (problem !== null) throw new Error(`realtime-gateway.json 不符合规格：${problem}`);
  return value as GatewayJson;
}

export function startupTimeoutMs(): number {
  return readGatewayJson().startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
}

/** 判题统一的默认配置：心跳很长（不干扰别的用例），重连很快 */
const DEFAULT_ENV: Record<string, string> = {
  HOST: '127.0.0.1',
  API_KEYS: `${KEY_A},${KEY_B}`,
  ALLOWED_ORIGINS: 'http://app.example',
  HEARTBEAT_MS: '60000',
  UPSTREAM_RETRY_MS: '50',
  UPSTREAM_TIMEOUT_MS: '5000',
  CLOSE_TIMEOUT_MS: '2000',
  PRESENCE_TTL_MS: '3000',
  LOG_LEVEL: 'warn',
};

export interface StartOptions {
  upstreamUrl: string;
  env?: Record<string, string>;
  /** 用完自动停止（在当前用例结束时）；在 beforeAll 里启动的传 false，自己在 afterAll 里停 */
  autoStop?: boolean;
}

/**
 * 启动一个网关并等它就绪。
 * 端口是先选好再交给网关的，几个测试文件同时启动网关时，偶尔会选到同一个：没抢到端口的那个还没退出，
 * 就绪检查已经从抢到的那个得到 200，两条用例就会用同一个网关。所以就绪后要确认端口是自己启动的进程在监听
 */
export async function startGateway(options: StartOptions): Promise<Gateway> {
  const config = readGatewayJson();
  for (let attempt = 1; ; attempt += 1) {
    const port = await freePort();
    const gateway = launch(config, port, {
      ...DEFAULT_ENV,
      UPSTREAM_URL: options.upstreamUrl,
      ...options.env,
    });
    try {
      await waitUntilReady(gateway, config);
      // 没启动起来的在上一步已经报错，到这里一定有进程号
      confirmGateway(port, gateway.pid!);
      if (options.autoStop !== false) onTestFinished(() => gateway.stop());
      return gateway;
    } catch (error) {
      await gateway.stop();
      const verdict =
        error instanceof PortTakenError ? 'taken' : await diagnosePort(port, gateway.logs());
      // 停下来以后再看，占着端口的程序可能刚好退出了：网关说的就是这个端口时也换一个再试
      const retry =
        verdict === 'taken' ||
        (verdict === 'unused' && new RegExp(`\\b${port}\\b`).test(gateway.logs()));
      if (retry && attempt < 3) continue;
      if (verdict === 'taken') {
        environmentProblem(`要用的端口被别的程序占着，换了 ${attempt} 次都是这样：${port}`);
      }
      const reason = verdict === 'unused' ? wrongPortNote('网关', port) : (error as Error).message;
      throw new Error(
        `被测网关没有就绪：${reason}\n启动命令：${config.start.join(' ')}（端口 ${port}）\n` +
          `网关输出：\n${gateway.logs() || '（没有输出）'}`,
        { cause: error },
      );
    }
  }
}

/** 只启动、不等就绪：检查「配置不对时启动失败」 */
export async function spawnGateway(options: StartOptions): Promise<Gateway> {
  const gateway = launch(readGatewayJson(), await freePort(), {
    ...DEFAULT_ENV,
    UPSTREAM_URL: options.upstreamUrl,
    ...options.env,
  });
  onTestFinished(() => gateway.stop());
  return gateway;
}

function launch(config: GatewayJson, port: number, env: Record<string, string>): Gateway {
  const [command, ...args] = config.start;
  if (command === undefined) throw new Error('realtime-gateway.json 的 start 为空');
  const child = spawn(command, args, {
    cwd: resolve(targetDir(), config.cwd ?? '.'),
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...inheritedEnv(), PORT: String(port), ...env },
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
    what: '网关',
    exited,
    stderr: () => errors,
    output: () => output,
    current: () => expect.getState().currentTestName,
  });
  const gateway = createHandle(child, port, exited, crash, () => output);
  running.add(gateway);
  registerPid(child.pid);
  void exited.then(() => {
    running.delete(gateway);
    unregisterPid(child.pid);
  });
  return gateway;
}

/** 被测网关只拿到判题给的配置：测试框架和开发者终端里的变量不传下去 */
function inheritedEnv(): NodeJS.ProcessEnv {
  const blocked =
    /^(NODE_ENV|TEST|MODE|VITEST.*|CONTRACT_.*|TINYPOOL.*|HOST|PORT|API_KEYS|UPSTREAM_.*|ALLOWED_ORIGINS|REDIS_.*|TICKET_TTL_MS|HEARTBEAT_MS|RUN_BUFFER_SIZE|MAX_.*|SLOW_CLIENT_TIMEOUT_MS|CLOSE_TIMEOUT_MS|PRESENCE_TTL_MS|LOG_LEVEL|NODE_USE_ENV_PROXY|(HTTPS?|ALL|NO)_PROXY)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !blocked.test(name)));
}

function createHandle(
  child: ChildProcess,
  port: number,
  exited: Promise<ExitInfo>,
  crash: CrashWatch,
  logs: () => string,
): Gateway {
  let done = false;
  void exited.then(() => (done = true));
  const signal = (name: NodeJS.Signals) => {
    crash.expectExit();
    if (child.pid === undefined) return;
    try {
      if (process.platform === 'win32') child.kill(name);
      else process.kill(-child.pid, name);
    } catch {
      // 已经退出
    }
  };
  return {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
    pid: child.pid,
    exited,
    signal,
    logs,
    crash,
    async stop() {
      if (done) return;
      signal('SIGTERM');
      const stopped = await Promise.race([
        exited.then(() => true),
        sleep(STOP_GRACE_MS).then(() => false),
      ]);
      if (!stopped) {
        signal('SIGKILL');
        await Promise.race([exited, sleep(STOP_GRACE_MS)]);
      }
    },
  };
}

async function waitUntilReady(gateway: Gateway, config: GatewayJson): Promise<void> {
  const timeoutMs = config.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const url = `${gateway.url}${config.readyPath}`;
  let exitInfo: ExitInfo | undefined;
  void gateway.exited.then((info) => (exitInfo = info));
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    let ready = false;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      const text = await response.text();
      ready = response.status === 200;
      last = `，最后一次返回 ${response.status}：${text.slice(0, 200)}`;
    } catch {
      // 还没开始监听
    }
    // 得到 200 也要看：自己的进程已经退出时，回答的可能是占着这个端口的别的程序
    if (exitInfo !== undefined) {
      throw new Error(`进程在就绪前退出（${describeExit(exitInfo)}）`);
    }
    if (ready) return;
    await sleep(50);
  }
  throw new Error(
    `${timeoutMs} 毫秒内 ${url} 没有返回 200` +
      (last ||
        '：你的网关还在运行，但没有开始监听环境变量 HOST、PORT 指定的地址。' +
          '常见的原因：端口写死了，或者没有读 PORT；开始监听之前卡住了'),
  );
}

/**
 * 确认端口由这次启动的网关监听，不是就抛出 PortTakenError。
 * confirmOwner 按父子关系找，包装命令先退出时，监听的进程成了孤儿，父子关系断了，但还在这次启动的进程组里。
 * 这也是自己的网关：启动方式不合规格由后面的要求指出，说成「端口被别的程序占着」学习者就找不到原因了
 */
function confirmGateway(port: number, pid: number): void {
  try {
    confirmOwner(port, pid);
  } catch (error) {
    if (!(error instanceof PortTakenError) || !groupListens(port, pid)) throw error;
  }
}

/** 连 127.0.0.1 的这个端口，会不会连到进程组 pgid 里的进程（launch 让进程组号等于进程号）；查不了时返回 false */
function groupListens(port: number, pgid: number): boolean {
  const query = ['-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fgn'];
  const { stdout } = spawnSync('lsof', query, { encoding: 'utf8' });
  const listeners: { group: number; address: string }[] = [];
  let group = 0;
  // 每个进程以一行 p 开头，接着一行 g 是进程组号，后面每个监听的地址各有一行 n。
  // g 可能缺，所以遇到 p 先归零，不沿用上一个进程的组号。没有装 lsof 时 stdout 是 null
  for (const line of (stdout ?? '').split('\n')) {
    if (line.startsWith('p')) group = 0;
    if (line.startsWith('g')) group = Number(line.slice(1));
    if (line.startsWith('n'))
      listeners.push({ group, address: line.slice(1, line.lastIndexOf(':')) });
  }
  // 写明 127.0.0.1 的优先于监听所有地址的
  const exact = listeners.filter(({ address }) => address === '127.0.0.1');
  const receivers = exact.length > 0 ? exact : listeners.filter(({ address }) => address === '*');
  return receivers.some((listener) => listener.group === pgid);
}

function pidDir(): string | undefined {
  const dir = process.env['CONTRACT_RUN_DIR'];
  return dir === undefined || !isAbsolute(dir) ? undefined : join(dir, 'pids');
}

function registerPid(pid: number | undefined): void {
  const dir = pidDir();
  if (pid !== undefined && dir !== undefined) writeFileSync(join(dir, String(pid)), '');
}

function unregisterPid(pid: number | undefined): void {
  const dir = pidDir();
  if (pid !== undefined && dir !== undefined) rmSync(join(dir, String(pid)), { force: true });
}
