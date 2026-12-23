import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo } from 'node:net';

/**
 * 判题和示例启动服务时用的端口。
 *
 * 服务只监听 127.0.0.1，连的时候也写 127.0.0.1。监听所有地址时，别的程序可能已经占着
 * 127.0.0.1 的同一个端口：macOS 上照样启动成功，请求却发给了那个程序。
 * 在本进程里监听 `listen(0, '127.0.0.1')` 就够了，不会撞端口；
 * 要先选好端口再启动别的进程时用 withFreePort 和 confirmOwner。
 */

/** 让系统分配一个 127.0.0.1 上空闲的端口。到服务真正监听之前，它仍可能被别的程序占走。 */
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

/** 127.0.0.1 的这个端口上有没有程序在监听 */
export function isPortListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    const finish = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

const SAYS_PORT_TAKEN = /EADDRINUSE|address already in use|port \d+ was already in use|已被占用/i;

/**
 * 判题启动的服务没有就绪、已经停掉之后，看端口是什么情况：
 * - taken：给它的端口被别的程序占着，是这台电脑的问题，换一个端口再试；
 * - unused：服务说端口被占用，给它的端口却空闲，是它没有用给它的端口，见 wrongPortNote；
 * - unrelated：和端口被占用无关。
 */
export async function diagnosePort(
  port: number,
  output: string,
): Promise<'taken' | 'unused' | 'unrelated'> {
  if (await isPortListening(port)) return 'taken';
  return SAYS_PORT_TAKEN.test(output) ? 'unused' : 'unrelated';
}

/** 判题命令按「指定的端口 N 是空闲的」认出这是练习代码的问题，见 packages/lesson-cli/src/environment.ts */
export function wrongPortNote(what: string, port: number): string {
  return (
    `你的${what}说端口被占用，但环境变量 PORT 指定的端口 ${port} 是空闲的。` +
    '检查端口是不是写死了、有没有读 PORT，或者同一个端口监听了两次'
  );
}

/** 端口被别的程序占着，或者连上的是别的程序。withFreePort 遇到它会换一个端口再试。 */
export class PortTakenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PortTakenError';
  }
}

/**
 * 选一个空闲端口交给 start；它抛出 PortTakenError 时换一个端口重来，一共 attempts 次。
 * 都不行时按判题环境的问题报告。start 抛出之前要自己结束已经启动的进程。
 */
export async function withFreePort<T>(
  start: (port: number) => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await start(await freePort());
    } catch (error) {
      if (!(error instanceof PortTakenError)) throw error;
      if (attempt >= attempts)
        environmentProblem(`换了 ${attempts} 次端口都被占用：${error.message}`);
    }
  }
}

/**
 * 确认 127.0.0.1 的这个端口由 pid 或它启动的进程监听，不是就抛出 PortTakenError。
 * 服务就绪以后调用。系统里没有能查的命令时不检查。
 */
export function confirmOwner(port: number, pid: number): void {
  const owners = listenerPids(port);
  if (owners === undefined || owners.length === 0) return;
  const family = descendants(pid);
  if (owners.some((owner) => family.has(owner))) return;
  throw new PortTakenError(
    `连 127.0.0.1:${port} 得到的是别的程序（进程号 ${owners.join('、')}）的回答`,
  );
}

/**
 * 问题出在这台电脑上：整次判题没有结论，不算练习没有满足要求，判题命令会自动再判一次。
 * 不在判题里运行时只是抛出这个说明。
 */
export function environmentProblem(problem: string): never {
  const file = process.env['MLL_JUDGE_ENVIRONMENT'];
  if (file !== undefined && file !== '') writeFileSync(file, problem);
  throw new Error(`${problem}\n期望：判题的环境正常\n实际：这不是练习代码的问题`);
}

/** 连 127.0.0.1 的这个端口会连到哪些进程；查不了时返回 undefined */
function listenerPids(port: number): number[] | undefined {
  if (process.platform === 'win32') {
    const result = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
    if (result.status !== 0) return undefined;
    return receivers(
      [...result.stdout.matchAll(/^\s*TCP\s+(\S+):(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/gm)]
        .filter((match) => Number(match[2]) === port)
        .map((match) => ({ address: match[1]!, pid: Number(match[3]) })),
    );
  }
  const result = spawnSync('lsof', ['-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpn'], {
    encoding: 'utf8',
  });
  // 退出码 1 是没有找到；没有装 lsof 时 error 有值
  if (result.error !== undefined) return undefined;
  const listeners: { address: string; pid: number }[] = [];
  let pid = 0;
  for (const line of result.stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    if (line.startsWith('n'))
      listeners.push({ address: line.slice(1, line.lastIndexOf(':')), pid });
  }
  return receivers(listeners);
}

/** 写明 127.0.0.1 的优先于监听所有地址的；只监听别的地址（如 ::1）的收不到 */
function receivers(listeners: readonly { address: string; pid: number }[]): number[] {
  const exact = listeners.filter(({ address }) => address === '127.0.0.1');
  const all = listeners.filter(({ address }) => ['*', '0.0.0.0', '[::]'].includes(address));
  return [...new Set((exact.length > 0 ? exact : all).map(({ pid }) => pid))];
}

function descendants(root: number): Set<number> {
  const family = new Set([root]);
  if (process.platform === 'win32') return family;
  const result = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  const rows = (result.stdout ?? '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  for (let grown = true; grown;) {
    grown = false;
    for (const [pid, parent] of rows) {
      if (pid === undefined || parent === undefined || family.has(pid) || !family.has(parent)) {
        continue;
      }
      family.add(pid);
      grown = true;
    }
  }
  return family;
}
