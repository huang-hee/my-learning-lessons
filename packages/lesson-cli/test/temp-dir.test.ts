import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pidNamespace, removeStaleTempDirs } from '../src/temp-dir.ts';

const MODULE = fileURLToPath(new URL('../src/temp-dir.ts', import.meta.url));

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'mll-temp-dir-test-'));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** 在另一个进程里建临时目录，系统临时目录换成 tmp */
const claimIn = (rest: string) => [
  '--input-type=module',
  '-e',
  `const { claimTempDir } = await import(${JSON.stringify(MODULE)});
   claimTempDir('lesson-report-');
   claimTempDir('mll-variant-');
   ${rest}`,
];
const env = () => ({ ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp });

function makeDir(name: string, owner?: string): string {
  const dir = join(tmp, name);
  mkdirSync(dir);
  if (owner !== undefined) writeFileSync(join(dir, 'owner.json'), owner);
  return dir;
}

/** 已经退出的进程的编号 */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

describe('临时目录', () => {
  it('进程中途退出时删掉自己建的', () => {
    const result = spawnSync(process.execPath, claimIn('process.exit(130);'), { env: env() });
    expect(result.status).toBe(130);
    expect(readdirSync(tmp)).toEqual([]);
  });

  it.runIf(process.platform !== 'win32')('进程被强行终止时来不及删，下次用到时先清理', async () => {
    const child = spawn(
      process.execPath,
      claimIn("console.log('ready'); setInterval(() => {}, 1000);"),
      { env: env() },
    );
    await once(child.stdout, 'data');
    child.kill('SIGKILL');
    await once(child, 'exit');
    expect(readdirSync(tmp)).toHaveLength(2);

    spawnSync(process.execPath, claimIn(''), { env: env() });
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('只删登记的进程已经不在的，别的目录和文件都不动', () => {
    const tool = 'my-learning-lessons';
    // Linux 上登记的是进程号空间，对不上的目录不处理
    const namespace = pidNamespace();
    const gone = makeDir(
      'lesson-report-aaaaaa',
      JSON.stringify({ tool, pid: deadPid(), namespace }),
    );
    const kept = [
      makeDir('lesson-report-bbbbbb', JSON.stringify({ tool, pid: process.pid, namespace })),
      makeDir('lesson-report-cccccc', JSON.stringify({ tool: '别的', pid: deadPid(), namespace })),
      makeDir('lesson-report-dddddd', '{'),
      makeDir('lesson-report-eeeeee'),
      makeDir('lesson-report-my-notes', JSON.stringify({ tool, pid: deadPid(), namespace })),
      makeDir('other-aaaaaa', JSON.stringify({ tool, pid: deadPid(), namespace })),
    ];
    removeStaleTempDirs(tmp);
    expect(existsSync(gone)).toBe(false);
    for (const dir of kept) expect(existsSync(dir)).toBe(true);
  });

  it('没有登记的旧目录，一天没动过才删', () => {
    const old = makeDir('lesson-report-aaaaaa');
    const recent = makeDir('lesson-report-bbbbbb');
    const before = new Date(Date.now() - 25 * 3600_000);
    utimesSync(old, before, before);
    removeStaleTempDirs(tmp);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });
});
