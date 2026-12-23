import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';

/**
 * PostgreSQL 占用的 System V 共享内存段和信号量。
 *
 * 每个实例（initdb 期间也一样）都要建一个 56 字节的段，用来发现「同一个数据目录被启动了两次」，
 * shared_memory_type 选 mmap 还是 sysv 都躲不开；macOS 上另外还要十几组 System V 信号量。
 * 它们归内核管，不随进程消失：创建它们的进程被 SIGKILL、或在沙盒里没有权限删除时，会一直留到重启电脑。
 * macOS 的段全系统只有 32 个（kern.sysv.shmmni），占满以后所有 PostgreSQL 都起不来；
 * Linux 默认 4096 个，信号量用的是不会留下来的 POSIX 信号量。
 *
 * 只用 Node 内置模块，课程命令（doctor）也会加载它。
 */

export interface Segment {
  id: number;
  /** PostgreSQL 用数据目录的 inode 当键 */
  key: number;
  /** 属于当前用户 */
  mine: boolean;
  /** 挂接着它的进程数 */
  attached: number;
  /** 字节数 */
  size: number;
  /** 创建它的进程号；0 表示看不到（在另一个容器里） */
  creator: number;
}

export interface SharedMemoryUsage {
  /** 全系统最多几个段；查不到时没有 */
  limit?: number;
  segments: Segment[];
}

/** 进程确实不在了。没有权限发信号（EPERM）说明进程在 */
export function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** 残留：自己名下、没有程序挂接、创建它的进程已经退出。只有这样的段才能删 */
export function isAbandoned(segment: Segment): boolean {
  return segment.mine && segment.attached === 0 && segment.creator > 0 && isGone(segment.creator);
}

function run(program: string, args: readonly string[]): string | undefined {
  const result = spawnSync(program, [...args], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, LC_ALL: 'C' },
  });
  return result.status === 0 ? result.stdout : undefined;
}

/** macOS 的 ipcs -m -a：T ID KEY MODE OWNER GROUP CREATOR CGROUP NATTCH SEGSZ CPID LPID … */
export function parseMacSegments(text: string, user: string): Segment[] {
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[0] === 'm' && fields.length >= 11)
    .map((fields) => ({
      id: Number(fields[1]),
      key: Number(fields[2]) >>> 0,
      mine: fields[4] === user,
      attached: Number(fields[8]),
      size: Number(fields[9]),
      creator: Number(fields[10]),
    }));
}

/** Linux 的 /proc/sysvipc/shm：key shmid perms size cpid lpid nattch uid … */
export function parseLinuxSegments(text: string, uid: number): Segment[] {
  return text
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((fields) => fields.length >= 8)
    .map((fields) => ({
      id: fields[1]!,
      key: fields[0]! >>> 0,
      mine: fields[7] === uid,
      attached: fields[6]!,
      size: fields[3]!,
      creator: fields[4]!,
    }));
}

/** 现有的段和上限；没有 System V 共享内存的系统（Windows）、查不到时返回 undefined */
export function sharedMemoryUsage(): SharedMemoryUsage | undefined {
  try {
    if (process.platform === 'darwin') {
      const text = run('/usr/bin/ipcs', ['-m', '-a']);
      if (text === undefined) return undefined;
      const limit = Number(run('/usr/sbin/sysctl', ['-n', 'kern.sysv.shmmni']));
      return {
        ...(limit > 0 ? { limit } : {}),
        segments: parseMacSegments(text, userInfo().username),
      };
    }
    if (process.platform === 'linux') {
      return {
        limit: Number(readFileSync('/proc/sys/kernel/shmmni', 'utf8')),
        segments: parseLinuxSegments(readFileSync('/proc/sysvipc/shm', 'utf8'), userInfo().uid),
      };
    }
  } catch {
    // 容器里可能没有挂 /proc/sysvipc
  }
  return undefined;
}

export type SharedMemoryState =
  /** 能用，或者查不出来（照常启动，起不来时再按 PostgreSQL 的报错判断） */
  | 'ok'
  /** 段或信号量已经用完 */
  | 'full'
  /** 当前程序在沙盒里，不允许用 */
  | 'blocked';

const PERL = '/usr/bin/perl';
/** 探测用的固定键（「MLL」加用户编号）：在沙盒里探测多少次，最多也只留下一个 */
const probeKey = () => 0x4d4c0000 + (userInfo().uid & 0xffff);

/**
 * 依次建、删一组信号量和一个段，每步出错就输出错误号。
 * 沙盒允许创建、不允许后续操作，所以在里面每运行一次 initdb 就留下一个删不掉的段；
 * 先试信号量（上限有八万多组），沙盒一般两样都禁，这样不占用只有 32 个的段。
 */
const PROBE = `
  my $key = shift;
  sub check { print int($!) and exit unless defined $_[0] }
  check(my $sem = semget($key, 1, 01600)); check(semctl($sem, 0, 0, 0));
  check(my $shm = shmget($key, 56, 01600)); check(shmctl($shm, 0, 0));
`;

/** 看共享内存现在能不能用。macOS 用系统自带的 perl 实际试一次，Linux 只比较数量 */
export function sharedMemoryState(): SharedMemoryState {
  if (process.platform === 'darwin' && existsSync(PERL)) {
    const errno = run(PERL, ['-e', PROBE, String(probeKey())])?.trim();
    // EPERM、ENOSPC。同时有别的探测先删掉了它（EINVAL）说明能用
    return errno === '1' ? 'blocked' : errno === '28' ? 'full' : 'ok';
  }
  const usage = process.platform === 'linux' ? sharedMemoryUsage() : undefined;
  return usage?.limit !== undefined && usage.segments.length >= usage.limit ? 'full' : 'ok';
}

/** 从 PostgreSQL 的报错看是不是共享内存、信号量的问题 */
export function sharedMemoryFailure(output: string): SharedMemoryState {
  const failed =
    /(?:could not create (?:shared memory segment|semaphores)|shmat\(.*\) failed|semctl\(.*\) failed): (.+)/.exec(
      output,
    )?.[1];
  if (failed?.startsWith('No space left on device') === true) return 'full';
  if (failed?.startsWith('Operation not permitted') === true) return 'blocked';
  return 'ok';
}

/** PostgreSQL 在每组信号量的最后一个上写这个值，那一次操作的进程号就是创建者 */
const PG_SEMAPHORE_MAGIC = 537;
/** 一个实例的信号量键从段的键往后排，最多看这么多个 */
const SEMAPHORE_KEYS = 64;

/** 键在 [key, key + 64) 里、确实由 PostgreSQL 创建、创建者已经退出的信号量组 */
function abandonedSemaphores(key: number): number[] {
  if (process.platform !== 'darwin' || !existsSync(PERL)) return [];
  const user = userInfo().username;
  // T ID KEY MODE OWNER GROUP CREATOR CGROUP NSEMS …
  const candidates = (run('/usr/bin/ipcs', ['-s', '-a']) ?? '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[0] === 's' && fields[4] === user)
    .filter((fields) => {
      const offset = (Number(fields[2]) >>> 0) - key;
      return offset >= 0 && offset < SEMAPHORE_KEYS;
    });
  if (candidates.length === 0) return [];
  // semctl 的命令编号：4 是 GETPID，5 是 GETVAL（sys/sem.h）
  const text = run(PERL, [
    '-e',
    'for (@ARGV) { my ($id, $last) = split /:/; printf "%d %d %d\\n", $id, semctl($id, $last, 5, 0) || 0, semctl($id, $last, 4, 0) || 0 }',
    ...candidates.map((fields) => `${fields[1]}:${Number(fields[8]) - 1}`),
  ]);
  return (text ?? '')
    .split('\n')
    .map((line) => line.split(' ').map(Number))
    .filter(([, value, pid]) => value === PG_SEMAPHORE_MAGIC && pid! > 0 && isGone(pid!))
    .map(([id]) => id!);
}

/**
 * 删掉某个数据目录的实例留下的段和信号量。PostgreSQL 的主进程没了以后，后端进程过一会儿才退出，
 * 所以还有进程挂接时最多等 waitMs。返回是不是都没有了；别的段一概不碰。
 */
export async function releaseIpc(key: number, waitMs = 5000): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const usage = sharedMemoryUsage();
    // 没有 System V 共享内存的系统没有要删的；macOS 上查不到（在沙盒里）时不能当作已经没有
    if (usage === undefined) return process.platform !== 'darwin';
    const own = usage.segments.filter((item) => item.mine && item.key === key);
    if (own.every(isAbandoned)) {
      for (const segment of own) run('ipcrm', ['-m', String(segment.id)]);
      for (const id of abandonedSemaphores(key)) run('ipcrm', ['-s', String(id)]);
      return own.length === 0 || !sharedMemoryUsage()?.segments.some((item) => item.key === key);
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** PostgreSQL 的段都是这么大。给使用者的清理命令加上这个条件，免得删到别的软件特意留着的段 */
const PG_SEGMENT_SIZE = 56;

const countAbandoned = (usage: SharedMemoryUsage) =>
  usage.segments.filter((item) => item.size === PG_SEGMENT_SIZE && isAbandoned(item)).length;

/** 残留的清理命令：只删自己名下、56 字节、没有程序挂接、创建它的进程已经退出的 */
export function cleanupCommand(platform: NodeJS.Platform = process.platform): string {
  const list =
    platform === 'linux'
      ? `awk -v me="$(id -u)" 'NR>1 && $8==me && $4==56 && $7==0 && $5>0 {print $2, $5}' /proc/sysvipc/shm`
      : `ipcs -m -a | awk -v me="$(id -un)" '$1=="m" && $5==me && $9==0 && $10==56 {print $2, $11}'`;
  return `${list} | while read id pid; do ps -p "$pid" >/dev/null || ipcrm -m "$id"; done`;
}

const listCommand = () =>
  process.platform === 'linux'
    ? 'cat /proc/sysvipc/shm（nattch 是 0、cpid 对应的进程已经不在，就是残留）'
    : 'ipcs -m -a（NATTCH 是 0、CPID 对应的进程已经不在，就是残留）';

function cleanupLines(): string[] {
  return [
    `确认：${listCommand()}`,
    '清理：下面的命令只删你自己名下、PostgreSQL 建的（56 字节）、没有程序挂接、创建它的进程已经退出的，不影响正在运行的 PostgreSQL',
    `  ${cleanupCommand()}`,
  ];
}

/** 段用完了：发生了什么、怎么确认、怎么安全地清理 */
export function describeFull(usage: SharedMemoryUsage | undefined): string {
  const abandoned = usage === undefined ? 0 : countAbandoned(usage);
  const counts =
    usage === undefined
      ? ''
      : `：上限 ${usage.limit ?? '未知'} 个，现在有 ${usage.segments.length} 个，其中 ${abandoned} 个是已经退出的程序留下的`;
  return [
    `系统的 System V 共享内存段用完了${counts}。PostgreSQL 每个实例都要占一个，所以起不来，不是代码的问题。`,
    ...(usage !== undefined && abandoned === 0
      ? [
          `这些段都有程序在用。运行 ipcs -m -a，CPID 一列是创建它们的程序，等它们结束或关掉不用的再试。`,
        ]
      : [
          ...cleanupLines(),
          '残留来自被强制结束的 PostgreSQL，或在 AI 编程工具的沙盒里运行过的数据库课程。',
        ]),
  ].join('\n');
}

export const BLOCKED_MESSAGE = [
  '现在的命令是在 macOS 沙盒里运行的（AI 编程工具执行命令时常这样），沙盒不允许 PostgreSQL 使用 System V 共享内存和信号量，所以起不来，不是代码的问题。',
  '在自己的终端里运行同一条命令，或者在编程工具里允许这条命令不经沙盒运行。',
].join('\n');

/** 还能启动，但已经有残留或快用完时的提醒；没有要说的返回 undefined */
export function describeUsage(usage: SharedMemoryUsage | undefined): string | undefined {
  if (usage?.limit === undefined) return undefined;
  const abandoned = countAbandoned(usage);
  const used = usage.segments.length;
  if (abandoned === 0 && used < usage.limit * 0.75) return undefined;
  return [
    `System V 共享内存段用了 ${used} 个（上限 ${usage.limit} 个），其中 ${abandoned} 个是已经退出的程序留下的；用完以后 PostgreSQL 都起不来`,
    ...(abandoned === 0 ? [] : cleanupLines()),
  ].join('\n');
}
