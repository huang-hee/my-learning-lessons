import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { startPostgres } from '../src/services/index.ts';
import { reclaimLeftovers } from '../src/services/leftovers.ts';
import { describeLocateMiss, locate, commonDirsFor } from '../src/services/locate.ts';
import { formatUnavailable, POSTGRES, REDIS } from '../src/services/shared.ts';
import {
  cleanEnv,
  fakeDocker,
  isAlive,
  isWindows,
  localPostgres,
  until,
  tempDir,
  NO_POSTGRES,
} from './services-helpers.ts';

const CLI = fileURLToPath(new URL('../src/services/cli.ts', import.meta.url));

function startCli(
  args: string[],
  env: NodeJS.ProcessEnv,
): {
  child: ChildProcessWithoutNullStreams;
  lines: Interface;
  next(): Promise<string>;
  exited: Promise<number | null>;
  stderr(): string;
} {
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const lines = createInterface({ input: child.stdout });
  const queue: string[] = [];
  const waiters: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  let ended = false;
  const endedError = () => new Error(`命令提前结束，没有更多输出。标准错误：\n${stderr}`);
  lines.on('line', (line) => {
    const waiter = waiters.shift();
    if (waiter === undefined) queue.push(line);
    else waiter.resolve(line);
  });
  // 命令没起来就退出时立刻报错并带上原因，不要一直等到用例超时
  child.once('close', () => {
    ended = true;
    for (const waiter of waiters.splice(0)) waiter.reject(endedError());
  });
  return {
    child,
    lines,
    next: () => {
      if (queue.length > 0) return Promise.resolve(queue.shift()!);
      if (ended) return Promise.reject(endedError());
      return new Promise<string>((resolve, reject) => waiters.push({ resolve, reject }));
    },
    exited: new Promise((resolve) => child.once('exit', (code) => resolve(code))),
    stderr: () => stderr,
  };
}

async function dataDirOf(url: string): Promise<string> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<{ dir: string }>("SELECT current_setting('data_directory') AS dir"))
      .rows[0]!.dir;
  } finally {
    await client.end();
  }
}

describe.skipIf(localPostgres === undefined)(`命令行入口 cli.ts${NO_POSTGRES}`, () => {
  it('起好后第一行输出连接地址；标准输入关闭后收尾退出', async () => {
    const cli = startCli(['postgres', '--sources', 'local'], cleanEnv());
    const url = await cli.next();
    expect(url).toMatch(/^postgres:\/\/postgres:[0-9a-f]{36}@127\.0\.0\.1:\d+\/postgres$/);
    const dir = await dataDirOf(url);
    expect(cli.stderr()).toContain('来源：本机安装的 PostgreSQL');
    cli.child.stdin.end();
    expect(await cli.exited).toBe(0);
    expect(existsSync(dir)).toBe(false);
  }, 120_000);

  it('标准输入里的 JSON 请求：createDatabase、dropDatabase，回复带上 id', async () => {
    const cli = startCli(['postgres', '--json', '--sources', 'local'], cleanEnv());
    const ready = JSON.parse(await cli.next()) as { url: string; source: string; version: string };
    expect(ready.source).toBe('local');
    cli.child.stdin.write(`${JSON.stringify({ id: 7, op: 'createDatabase' })}\n`);
    const created = JSON.parse(await cli.next()) as {
      id: number;
      ok: boolean;
      name: string;
      url: string;
    };
    expect(created).toMatchObject({ id: 7, ok: true });
    expect(created.url).toContain(created.name);
    cli.child.stdin.write(`${JSON.stringify({ id: 8, op: 'dropDatabase', name: created.name })}\n`);
    expect(JSON.parse(await cli.next())).toEqual({ id: 8, ok: true });
    cli.child.stdin.write(`${JSON.stringify({ id: 9, op: 'dropDatabase', name: 'postgres' })}\n`);
    expect(JSON.parse(await cli.next())).toMatchObject({
      id: 9,
      ok: false,
      error: '不是本次建的库，不删：postgres',
    });
    cli.child.stdin.end();
    expect(await cli.exited).toBe(0);
  }, 120_000);

  it.skipIf(isWindows)(
    '收到 SIGTERM 时收尾退出',
    async () => {
      const cli = startCli(['postgres', '--sources', 'local'], cleanEnv());
      const dir = await dataDirOf(await cli.next());
      cli.child.kill('SIGTERM');
      expect(await cli.exited).toBe(0);
      expect(existsSync(dir)).toBe(false);
      await until(() => !isAlive(cli.child.pid!), '进程退出');
    },
    120_000,
  );

  it.skipIf(isWindows)(
    '启动期间收到 SIGTERM 时不等启动完，尽快结束，不留临时目录',
    async () => {
      const tmp = tempDir('cli-tmp-');
      const cli = startCli(['postgres', '--sources', 'local'], cleanEnv({ TMPDIR: tmp }));
      // 临时目录建出来说明正在 initdb 或等就绪
      await until(() => readdirSync(tmp).length > 0, '开始启动');
      const started = Date.now();
      cli.child.kill('SIGTERM');
      expect(await cli.exited).toBe(0);
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(readdirSync(tmp)).toEqual([]);
    },
    120_000,
  );

  it.skipIf(isWindows)(
    '标准错误被对方关掉后，写入不会让看护进程崩掉，收尾照常',
    async () => {
      const cli = startCli(['postgres', '--sources', 'local'], cleanEnv());
      cli.child.stderr.destroy();
      const dir = await dataDirOf(await cli.next());
      cli.child.stdin.end();
      expect(await cli.exited).toBe(0);
      expect(existsSync(dir)).toBe(false);
    },
    120_000,
  );

  it.skipIf(isWindows)(
    '看护进程已经不在时，再发请求得到报错，判题进程不崩',
    async () => {
      const pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
      const dir = await dataDirOf(pg.url);
      const postmaster = Number(readFileSync(join(dir, 'postmaster.pid'), 'utf8').split('\n')[0]);
      process.kill(pg.pid, 'SIGKILL');
      await until(() => !isAlive(pg.pid), '看护进程退出');
      const error = await pg.createDatabase().then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
      expect(error?.message).toContain('服务已经结束');
      // 看护进程被单独 kill -9 时来不及收尾，由下一次启动收回
      await reclaimLeftovers();
      // 别的测试文件里的看护进程可能同时在收回这个目录：停 PostgreSQL 和删目录的不一定是这一次调用，等它做完
      await until(() => !isAlive(postmaster), 'PostgreSQL 退出');
      await until(() => !existsSync(dir), '临时目录被收回');
    },
    120_000,
  );
});

describe('都没有可用来源时的报错', () => {
  it.skipIf(isWindows)(
    '命令行以退出码 3 结束，写明找过哪些地方和三种办法',
    async () => {
      const docker = fakeDocker({ down: true });
      const cli = startCli(['postgres', '--sources', 'env,docker'], docker.env);
      expect(await cli.exited).toBe(3);
      const message = cli.stderr();
      expect(message).toContain('1. 环境变量 TEST_DATABASE_URL：没有设置');
      expect(message).toContain(
        '2. Docker（postgres:18-alpine）：装了 docker 命令，但 Docker 没有运行',
      );
      expect(message).toContain('A. 在本机安装 PostgreSQL');
      expect(message).toContain('https://www.postgresql.org/download/');
      expect(message).toContain('B. 安装并打开 Docker Desktop');
      expect(message).toContain(
        'C. 已经有一个可以随便用的 PostgreSQL：设置环境变量 TEST_DATABASE_URL=',
      );
    },
    120_000,
  );

  it('Redis 的说明指向 Redis 的安装页，写明编号库的用法', () => {
    const text = formatUnavailable(REDIS, [
      { source: 'env', where: '环境变量 TEST_REDIS_URL', outcome: '没有设置' },
    ]);
    expect(text).toContain(REDIS.installUrl);
    expect(text).toContain('TEST_REDIS_URL=redis://');
    expect(text).toContain('编号库');
  });
});

/** 在目录里放一个假的程序，--version 输出给定文字 */
function fakeProgram(dir: string, name: string, output: string): void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\necho "${output}"\n`);
  chmodSync(path, 0o755);
}

describe.skipIf(isWindows)('查找本机安装的程序', () => {
  it('PATH 上的版本太低时跳过它，继续查常见安装位置，并在说明里写出版本和下限', () => {
    const root = tempDir('locate-');
    const old = join(root, 'old-bin');
    const keg = join(root, 'opt', 'postgresql@17', 'bin');
    for (const name of ['postgres', 'initdb']) {
      fakeProgram(old, name, `${name} (PostgreSQL) 14.9`);
      fakeProgram(keg, name, `${name} (PostgreSQL) 17.2`);
    }
    const result = locate('postgres', { env: { PATH: old }, commonDirs: [keg] });
    expect(result.found?.dir).toBe(keg);
    expect(result.found?.version).toBe('17.2');
    expect(result.tooOld.map((install) => install.version)).toEqual(['14.9']);

    const onlyOld = locate('postgres', { env: { PATH: old }, commonDirs: [] });
    expect(onlyOld.found).toBeUndefined();
    expect(describeLocateMiss('postgres', onlyOld)).toContain('版本 14.9 低于要求的 16');
  });

  it('只有 postgres 没有 initdb 的目录不算', () => {
    const root = tempDir('locate-');
    fakeProgram(root, 'postgres', 'postgres (PostgreSQL) 18.1');
    const result = locate('postgres', { env: { PATH: root }, commonDirs: [] });
    expect(result.found).toBeUndefined();
    expect(describeLocateMiss('postgres', result)).toContain('都没有找到 initdb、postgres');
  });

  it('Redis 从 --version 的 v= 里取版本', () => {
    const root = tempDir('locate-');
    fakeProgram(root, 'redis-server', 'Redis server v=7.0.15 sha=00000000:0 malloc=libc bits=64');
    const result = locate('redis', { env: { PATH: root }, commonDirs: [] });
    expect(result.found).toBeUndefined();
    expect(describeLocateMiss('redis', result)).toContain(
      `版本 7.0.15 低于要求的 ${REDIS.minVersion}`,
    );
  });

  it('Windows 查 Program Files\\PostgreSQL\\<版本>\\bin，版本大的在前', () => {
    const programFiles = tempDir('program-files-');
    for (const version of ['16', '18', '17'])
      mkdirSync(join(programFiles, 'PostgreSQL', version, 'bin'), { recursive: true });
    const dirs = commonDirsFor('postgres', 'win32', { ProgramFiles: programFiles });
    expect(dirs.slice(0, 3)).toEqual(
      ['18', '17', '16'].map((version) => join(programFiles, 'PostgreSQL', version, 'bin')),
    );
  });

  it('macOS 和 Linux 的常见位置包括 Homebrew 的 opt 目录、Postgres.app、Debian 的 /usr/lib/postgresql', () => {
    // 这些目录是否存在取决于机器，只核对列出的规则：存在的版本目录才会出现
    const mac = commonDirsFor('postgres', 'darwin', {});
    expect(mac).toContain('/Applications/Postgres.app/Contents/Versions/latest/bin');
    if (existsSync('/opt/homebrew/opt/postgresql@18'))
      expect(mac).toContain('/opt/homebrew/opt/postgresql@18/bin');
    const linux = commonDirsFor('postgres', 'linux', {});
    if (existsSync('/usr/lib/postgresql'))
      expect(linux.some((dir) => dir.startsWith('/usr/lib/postgresql/'))).toBe(true);
    expect(POSTGRES.minVersion).toBe('16');
  });
});
