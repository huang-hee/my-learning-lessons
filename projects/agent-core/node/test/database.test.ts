import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { transaction } from '../src/db/database.ts';
import { acquireInstanceLock, InstanceLockError } from '../src/db/instance-lock.ts';
import { migrate } from '../src/db/migrations.ts';

const dir = mkdtempSync(join(tmpdir(), 'agent-core-node-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('事务', () => {
  it('SQLite 已经自己回滚时，调用方拿到的是原始错误', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    db.exec('INSERT INTO t VALUES (1)');
    expect(() =>
      transaction(db, () => {
        db.exec('INSERT OR ROLLBACK INTO t VALUES (1)');
      }),
    ).toThrow(/UNIQUE constraint failed/);
    expect(db.isTransaction).toBe(false);
  });

  it('出错时回滚全部写入', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    expect(() =>
      transaction(db, () => {
        db.exec('INSERT INTO t VALUES (1)');
        throw new Error('中途失败');
      }),
    ).toThrow('中途失败');
    expect(db.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 0 });
  });
});

it('迁移在拿到写锁之后读取现有版本，每个版本只执行一次', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db);
    db.exec(
      'ALTER TABLE runs DROP COLUMN agent_snapshot; DROP INDEX notes_owner; PRAGMA user_version = 1',
    );
    const prepare = db.prepare.bind(db);
    const versionReads: boolean[] = [];
    vi.spyOn(db, 'prepare').mockImplementation((sql) => {
      if (sql === 'PRAGMA user_version') versionReads.push(db.isTransaction);
      return prepare(sql);
    });
    migrate(db);
    migrate(db);
    expect(versionReads).toEqual([true, true]);
    expect(prepare('PRAGMA user_version').get()?.user_version).toBe(3);
    expect(
      prepare('PRAGMA table_info(runs)')
        .all()
        .filter(({ name }) => name === 'agent_snapshot'),
    ).toHaveLength(1);
  } finally {
    db.close();
  }
});

describe('独占数据文件', () => {
  it('同一个数据文件第二次加锁失败，释放后可以再次加锁', () => {
    const dbPath = join(dir, 'a.db');
    const first = acquireInstanceLock(dbPath);
    expect(() => acquireInstanceLock(dbPath)).toThrow(InstanceLockError);
    first.release();
    acquireInstanceLock(dbPath).release();
  });

  // Windows 建符号链接需要额外权限
  it.skipIf(process.platform === 'win32')('符号链接和它指向的文件用同一把锁', () => {
    const dbPath = join(dir, 'real.db');
    writeFileSync(dbPath, '');
    symlinkSync(dbPath, join(dir, 'link.db'));
    const lock = acquireInstanceLock(dbPath);
    expect(() => acquireInstanceLock(join(dir, 'link.db'))).toThrow(/正被另一个实例使用/);
    lock.release();
  });

  it.skipIf(process.platform === 'win32')('符号链接指向的文件不存在时报错', () => {
    symlinkSync(join(dir, 'missing.db'), join(dir, 'dangling.db'));
    expect(() => acquireInstanceLock(join(dir, 'dangling.db'))).toThrow(/符号链接/);
  });

  it('不同的数据文件互不影响', () => {
    const a = acquireInstanceLock(join(dir, 'b.db'));
    const b = acquireInstanceLock(join(dir, 'c.db'));
    a.release();
    b.release();
  });
});

const run = promisify(execFile);
const child = new URL('./lock-child.ts', import.meta.url).pathname;

describe('独占数据文件：跨进程', () => {
  it('两个进程同时加锁，恰好一个成功（连续 10 次）', async () => {
    for (let round = 0; round < 10; round += 1) {
      const dbPath = join(dir, `race-${round}.db`);
      const results = await Promise.all([
        run(process.execPath, [child, dbPath, '1500']),
        run(process.execPath, [child, dbPath, '1500']),
      ]);
      const outputs = results.map((result) => result.stdout.trim());
      expect(
        outputs.filter((output) => output === 'locked'),
        `第 ${round + 1} 次：${outputs.join(' / ')}`,
      ).toHaveLength(1);
      expect(outputs.find((output) => output !== 'locked')).toContain('正被另一个实例使用');
    }
  }, 60_000);

  it('锁文件只读时报错，不会假装拿到了锁', () => {
    const dbPath = join(dir, 'readonly.db');
    writeFileSync(`${dbPath}.lock`, '');
    chmodSync(`${dbPath}.lock`, 0o444);
    expect(() => acquireInstanceLock(dbPath)).toThrow(/只读/);
  });

  it('锁文件损坏时说明是损坏，不说成被占用', () => {
    const dbPath = join(dir, 'corrupt.db');
    writeFileSync(`${dbPath}.lock`, 'not a sqlite file '.repeat(20));
    expect(() => acquireInstanceLock(dbPath)).toThrow(/已损坏/);
  });

  it('锁文件的位置是目录时给出中文说明', () => {
    const dbPath = join(dir, 'dir-as-lock.db');
    mkdirSync(`${dbPath}.lock`);
    expect(() => acquireInstanceLock(dbPath)).toThrow(/无法打开锁文件/);
  });
});
