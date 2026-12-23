import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { isGone, releaseIpc } from './ipc.ts';

/**
 * 看护进程的临时目录，兼做登记：目录里的 owner.json 写着看护进程、服务进程和共享内存的键。
 * 看护进程正常收尾时整个目录删掉；它自己被 SIGKILL（结束整棵进程树、killall node、内存不足）时来不及收尾，
 * 下一个看护进程启动时、运行 pnpm lesson doctor 时，按登记停掉留下的服务、删掉共享内存和目录。
 * 只认登记过、且看护进程已经不在的，别的目录、进程、共享内存段一概不碰。
 *
 * 只用 Node 内置模块。
 */

const PREFIXES = {
  postgres: 'mll-postgres-',
  redis: 'mll-redis-',
  docker: 'mll-docker-env-',
  agent: 'agent-backend-',
} as const;
type Kind = keyof typeof PREFIXES;

/** 留下的服务进程：命令行里应有的程序名，和依次发出的信号（每个最多等几毫秒） */
const SERVERS: Record<Kind, { program: RegExp; stop: readonly [NodeJS.Signals, number][] }> = {
  // 不直接 SIGKILL PostgreSQL：它的后端进程会失去主进程，共享内存也不会释放
  postgres: {
    program: /postgres|initdb/,
    stop: [
      ['SIGINT', 5000],
      ['SIGQUIT', 5000],
    ],
  },
  redis: {
    program: /redis-server/,
    stop: [
      ['SIGTERM', 5000],
      ['SIGKILL', 2000],
    ],
  },
  docker: { program: /docker/, stop: [['SIGTERM', 5000]] },
  agent: {
    program: /node/,
    stop: [
      ['SIGTERM', 6000],
      ['SIGKILL', 2000],
    ],
  },
};

interface Owner {
  kind: Kind;
  /** 看护进程 */
  guard: number;
  /** Linux 的进程号空间：几个容器共用一个临时目录时，别的容器里的进程号对不上，不处理 */
  namespace: string;
  /** 正在运行的服务进程（PostgreSQL 初始化时是 initdb） */
  server?: number;
  /** PostgreSQL 数据目录的共享内存键 */
  ipcKey?: number;
}

const OWNER_FILE = 'owner.json';

function pidNamespace(): string {
  try {
    return process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '';
  } catch {
    return '';
  }
}

export interface TempDir {
  root: string;
  /** 补充登记：起了服务进程、建好数据目录之后马上调用 */
  record: (patch: Pick<Owner, 'server' | 'ipcKey'>) => void;
}

/** 建临时目录并登记当前进程是它的看护进程 */
export function claimTempDir(kind: Kind): TempDir {
  const root = mkdtempSync(join(tmpdir(), PREFIXES[kind]));
  let owner: Owner = { kind, guard: process.pid, namespace: pidNamespace() };
  const record = (patch: Partial<Owner>) => {
    owner = { ...owner, ...patch };
    writeFileSync(join(root, OWNER_FILE), JSON.stringify(owner));
  };
  record({});
  return { root, record };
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

/** 进程的启动时刻和命令行；进程不在、查不到时返回 undefined */
function inspect(pid: number): { startedAt: number; command: string } | undefined {
  const result = spawnSync('ps', ['-ww', '-o', 'lstart=,command=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
  // 如 Mon Dec 21 17:38:51 2026     /opt/homebrew/bin/postgres -D …
  const match = /^\s*(\w{3} \w{3} [ \d]\d [\d:]{8} \d{4})\s+(.*)/s.exec(result.stdout ?? '');
  if (match === null) return undefined;
  return { startedAt: Date.parse(match[1]!), command: match[2]! };
}

/** ps 给的启动时刻只精确到秒，Linux 上还会差一点 */
const CLOCK_SLACK_MS = 5000;

/**
 * 登记的看护进程还在不在。进程号可能已经给了别的程序：登记之后才启动的，就不是它。
 * 查不出来时当作还在，不处理。
 */
function guardAlive(pid: number, recordedAt: number): boolean {
  if (isGone(pid)) return false;
  const found = inspect(pid);
  return found === undefined || found.startedAt <= recordedAt + CLOCK_SLACK_MS;
}

async function stopServer(owner: Owner, recordedAt: number): Promise<boolean> {
  const { server: pid } = owner;
  if (pid === undefined || isGone(pid)) return true;
  const { program, stop } = SERVERS[owner.kind];
  const found = inspect(pid);
  if (found === undefined) return isGone(pid);
  // 进程号已经给了别的程序
  if (!program.test(found.command) || found.startedAt > recordedAt + CLOCK_SLACK_MS) return true;
  for (const [signal, waitMs] of stop) {
    try {
      process.kill(pid, signal);
    } catch {
      break;
    }
    const deadline = Date.now() + waitMs;
    while (!isGone(pid) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (isGone(pid)) return true;
  }
  return isGone(pid);
}

function readOwner(root: string): { owner: Owner; recordedAt: number } | undefined {
  try {
    const dir = lstatSync(root);
    const uid = userInfo().uid;
    // Linux 的 /tmp 是所有用户共用的：只信自己建的目录
    if (!dir.isDirectory() || (uid >= 0 && dir.uid !== uid)) return undefined;
    const file = join(root, OWNER_FILE);
    const owner = JSON.parse(readFileSync(file, 'utf8')) as Owner;
    if (!Number.isInteger(owner.guard) || !(owner.kind in SERVERS)) return undefined;
    return { owner, recordedAt: lstatSync(file).mtimeMs };
  } catch {
    return undefined;
  }
}

/**
 * 收回看护进程已经不在的临时目录，返回收回了几个。没能收干净的（如还有进程挂接着共享内存）保留登记，下次再试。
 * 几个看护进程同时收回同一个目录没有影响。
 */
export async function reclaimLeftovers(dir = tmpdir()): Promise<number> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  const reclaimed = await Promise.all(
    names
      .filter((name) => Object.values(PREFIXES).some((prefix) => name.startsWith(prefix)))
      .map(async (name) => {
        const root = join(dir, name);
        const found = readOwner(root);
        if (found === undefined) return false;
        const { owner, recordedAt } = found;
        if (owner.namespace !== pidNamespace() || guardAlive(owner.guard, recordedAt)) return false;
        if (!(await stopServer(owner, recordedAt))) return false;
        if (owner.ipcKey !== undefined && !(await releaseIpc(owner.ipcKey))) return false;
        removeDir(root);
        return true;
      }),
  );
  return reclaimed.filter(Boolean).length;
}
