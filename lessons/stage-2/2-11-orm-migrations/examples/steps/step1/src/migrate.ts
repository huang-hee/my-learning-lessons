import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';

// region load
export interface Migration {
  /** 文件名去掉 .up.sql，如 0002_add_parts */
  id: string;
  up: string;
  /** 没有 .down.sql 文件时为 null：这个迁移不能撤销 */
  down: string | null;
  /** up 文件内容的 SHA-256，用来发现已经执行过的文件又被改了 */
  checksum: string;
}

/** 读出目录里的迁移，按文件名排序。编号要补零（0002 而不是 2），按字符串排才和数字顺序一致 */
export async function loadMigrations(dir: string): Promise<Migration[]> {
  const files = await readdir(dir);
  const ids = files
    .filter((file) => file.endsWith('.up.sql'))
    .map((file) => file.slice(0, -'.up.sql'.length))
    .sort();
  return Promise.all(
    ids.map(async (id) => {
      const up = await readFile(join(dir, `${id}.up.sql`), 'utf8');
      const down = files.includes(`${id}.down.sql`)
        ? await readFile(join(dir, `${id}.down.sql`), 'utf8')
        : null;
      return { id, up, down, checksum: createHash('sha256').update(up).digest('hex') };
    }),
  );
}
// endregion load

// region up
/**
 * 执行迁移，返回这次执行了哪些。
 * 起始版本：每次都把所有文件从头执行一遍，没有记录执行过哪些。第 2 步改。
 */
export async function migrateUp(pool: Pool, dir: string): Promise<string[]> {
  const migrations = await loadMigrations(dir);
  for (const migration of migrations) {
    await pool.query(migration.up);
  }
  return migrations.map((m) => m.id);
}
// endregion up

/** 撤销最近执行的一个迁移，返回它的编号。第 3 步写 */
export function migrateDown(pool: Pool, dir: string): Promise<string | null> {
  void pool;
  void dir;
  return Promise.reject(new Error('migrateDown 还没写'));
}

export interface MigrationStatus {
  id: string;
  /** applied：已执行；pending：还没执行；changed：执行过之后文件又被改了 */
  state: 'applied' | 'pending' | 'changed';
}

/** 每个迁移的状态。起始版本没有记录，全部当成没执行过。第 2 步改 */
export async function migrationStatus(pool: Pool, dir: string): Promise<MigrationStatus[]> {
  void pool;
  const migrations = await loadMigrations(dir);
  return migrations.map((m) => ({ id: m.id, state: 'pending' }));
}
