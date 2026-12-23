import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cleanupCommand,
  describeFull,
  describeUsage,
  isAbandoned,
  parseLinuxSegments,
  parseMacSegments,
  sharedMemoryFailure,
  type Segment,
  type SharedMemoryUsage,
} from '../src/services/ipc.ts';
import { waitForSharedMemory } from '../src/services/postgres.ts';
import { formatSharedMemoryUnavailable } from '../src/services/shared.ts';
import { isWindows, tempDir } from './services-helpers.ts';

/** 已经退出的进程的编号 */
const gonePid = () => spawnSync(process.execPath, ['-e', '']).pid;

const segment = (extra: Partial<Segment> = {}): Segment => ({
  id: 1,
  key: 1,
  mine: true,
  attached: 0,
  size: 56,
  creator: process.pid,
  ...extra,
});

const MAC_HEADER = `IPC status from <running system> as of Mon Dec 21 17:45:16 PST 2026
T     ID     KEY        MODE       OWNER    GROUP  CREATOR   CGROUP NATTCH  SEGSZ  CPID  LPID   ATIME    DTIME    CTIME
Shared Memory:
`;

describe('读系统里的共享内存段', () => {
  it('macOS 的 ipcs 和 Linux 的 /proc/sysvipc/shm', () => {
    const mac = `${MAC_HEADER}m 16515103 0x0663ba37 --rw-------  someone    staff  someone    staff      9     56  15933  15933 17:45:16 17:45:16 17:45:16
m 196608 0xf0000001 --rw-------     root    wheel     root    wheel      0   4096    321      0 no-entry no-entry 10:00:00
`;
    expect(parseMacSegments(mac, 'someone')).toEqual([
      { id: 16515103, key: 0x0663ba37, mine: true, attached: 9, size: 56, creator: 15933 },
      { id: 196608, key: 0xf0000001, mine: false, attached: 0, size: 4096, creator: 321 },
    ]);
    const linux = `       key      shmid perms                  size  cpid  lpid nattch   uid   gid  cuid  cgid      atime      dtime      ctime                   rss                  swap
  -2147483 32768   600                    56  4242  4242      0  1000  1000  1000  1000 1797903916 1797903916 1797903916                  4096                     0
`;
    expect(parseLinuxSegments(linux, 1000)).toEqual([
      { id: 32768, key: -2147483 >>> 0, mine: true, attached: 0, size: 56, creator: 4242 },
    ]);
  });

  it('只有自己名下、没有挂接、创建者已经退出的才算残留', () => {
    const creator = gonePid();
    expect(isAbandoned(segment({ creator }))).toBe(true);
    expect(isAbandoned(segment({ creator, mine: false }))).toBe(false);
    expect(isAbandoned(segment({ creator, attached: 1 }))).toBe(false);
    expect(isAbandoned(segment({ creator: process.pid }))).toBe(false);
    expect(isAbandoned(segment({ creator: 0 }))).toBe(false);
  });

  it('从 PostgreSQL 的报错分出用完了和沙盒不允许', () => {
    const fatal = (text: string) => `running bootstrap script ... [1] FATAL:  ${text}`;
    expect(
      sharedMemoryFailure(fatal('could not create shared memory segment: No space left on device')),
    ).toBe('full');
    expect(
      sharedMemoryFailure(fatal('could not create shared memory segment: Operation not permitted')),
    ).toBe('blocked');
    expect(
      sharedMemoryFailure(
        fatal('semctl(214302744, 16, SETVAL, 536) failed: Operation not permitted'),
      ),
    ).toBe('blocked');
    expect(sharedMemoryFailure(fatal('could not write to file: No space left on device'))).toBe(
      'ok',
    );
  });
});

describe('段用完时', () => {
  const full = (creator: number): SharedMemoryUsage => ({
    limit: 32,
    segments: Array.from({ length: 32 }, (_, id) => segment({ id, creator })),
  });
  const wait = (
    states: ('ok' | 'full' | 'blocked')[],
    usage: SharedMemoryUsage,
    timeoutMs = 10_000,
  ) => {
    const notes: string[] = [];
    const result = waitForSharedMemory(
      { signal: new AbortController().signal, note: (text) => notes.push(text) },
      Date.now() + timeoutMs,
      { state: () => states.shift() ?? 'full', usage: () => usage },
    ).then(
      () => undefined,
      (error: unknown) => (error as Error).message,
    );
    return { notes, result };
  };

  it('被正在运行的程序占着：排队等，有空闲就继续，只提示一次', async () => {
    const { notes, result } = wait(['full', 'full', 'ok'], full(process.pid));
    expect(await result).toBeUndefined();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('等正在运行的 PostgreSQL 实例结束');
  });

  it('等到限时还没有空闲：说明都有程序在用，不给清理命令', async () => {
    const message = await wait([], full(process.pid), 600).result;
    expect(message).toContain('上限 32 个，现在有 32 个，其中 0 个');
    expect(message).toContain('这些段都有程序在用');
    expect(message).not.toContain('ipcrm');
  });

  it('全是残留：等不来，马上说明发生了什么、怎么确认、怎么清理', async () => {
    const { notes, result } = wait([], full(gonePid()));
    const message = await result;
    expect(notes).toEqual([]);
    expect(message).toContain('System V 共享内存段用完了：上限 32 个，现在有 32 个，其中 32 个');
    expect(message).toContain('确认：');
    expect(message).toContain(cleanupCommand());
    const text = formatSharedMemoryUnavailable(message!, [
      { source: 'local', where: '本机安装的 PostgreSQL', outcome: message! },
      { source: 'docker', where: 'Docker（postgres:18-alpine）', outcome: 'Docker 没有运行' },
    ]);
    expect(text).toMatch(/^本机安装的 PostgreSQL 现在起不来。\n系统的 System V/);
    expect(text).toContain('- Docker（postgres:18-alpine）：Docker 没有运行');
    // 已经装了，不劝人重新安装
    expect(text).not.toContain('在本机安装 PostgreSQL');
  });

  it('在沙盒里：不等，说明换到自己的终端', async () => {
    expect(await wait(['blocked'], full(process.pid)).result).toContain('在自己的终端里运行');
  });

  it('还没用完时，只在有残留或快用完时提醒', () => {
    const usage = (count: number, creator: number) => ({
      limit: 32,
      segments: Array.from({ length: count }, (_, id) => segment({ id, creator })),
    });
    expect(describeUsage(usage(3, process.pid))).toBeUndefined();
    expect(describeUsage(usage(24, process.pid))).toContain('用了 24 个（上限 32 个）');
    expect(describeUsage(usage(1, gonePid()))).toContain('ipcrm');
    expect(describeUsage({ segments: [] })).toBeUndefined();
    expect(describeFull(undefined)).toContain('确认：');
  });

  it.skipIf(isWindows)('清理命令只删残留（用假的 ipcs、ipcrm 核对，不动系统里真的段）', () => {
    const bin = tempDir('fake-ipcs-');
    const log = join(bin, 'removed');
    const me = userInfo().username;
    const gone = gonePid();
    const row = (id: number, owner: string, attached: number, size: number, creator: number) =>
      `m ${id} 0x00000001 --rw------- ${owner} staff ${owner} staff ${attached} ${size} ${creator} 0 no-entry no-entry 17:42:33`;
    writeFileSync(
      join(bin, 'ipcs'),
      `#!/bin/sh\ncat <<'END'\n${MAC_HEADER}${[
        row(11, me, 0, 56, gone),
        row(12, me, 0, 56, process.pid),
        row(13, me, 2, 56, gone),
        row(14, 'someone-else', 0, 56, gone),
        row(15, me, 0, 4096, gone),
        row(16, me, 0, 56, gone),
      ].join('\n')}\nEND\n`,
    );
    writeFileSync(join(bin, 'ipcrm'), `#!/bin/sh\necho "$@" >> '${log}'\n`);
    for (const name of ['ipcs', 'ipcrm']) chmodSync(join(bin, name), 0o755);
    const result = spawnSync('sh', ['-c', cleanupCommand('darwin')], {
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` },
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('-m 11\n-m 16\n');
  });
});
