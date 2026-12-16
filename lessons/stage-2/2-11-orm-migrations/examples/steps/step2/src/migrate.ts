import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';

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

// region applied
/** 迁移记录表：执行过哪些迁移、当时文件的校验和 */
const CREATE_TABLE = `create table if not exists schema_migrations (
  id         text primary key,
  checksum   text not null,
  applied_at timestamptz not null default now()
)`;

async function appliedMigrations(client: PoolClient): Promise<Map<string, string>> {
  await client.query(CREATE_TABLE);
  const result = await client.query<{ id: string; checksum: string }>(
    'select id, checksum from schema_migrations',
  );
  return new Map(result.rows.map((row) => [row.id, row.checksum]));
}
// endregion applied

// region up
/** 执行还没执行过的迁移，返回这次执行了哪些。已经执行过的文件被改过时报错，一个都不执行 */
export async function migrateUp(pool: Pool, dir: string): Promise<string[]> {
  const migrations = await loadMigrations(dir);
  const client = await pool.connect();
  try {
    const applied = await appliedMigrations(client);
    for (const migration of migrations) {
      const checksum = applied.get(migration.id);
      if (checksum !== undefined && checksum !== migration.checksum) {
        throw new Error(
          `${migration.id}.up.sql 执行过之后又被改过：已执行的迁移不能改，要改就新写一个迁移`,
        );
      }
    }
    const done: string[] = [];
    for (const migration of migrations.filter((m) => !applied.has(m.id))) {
      // 迁移内容和这一行记录在同一个事务里：要么都生效，要么都不生效
      await client.query('begin');
      try {
        await client.query(migration.up);
        await client.query('insert into schema_migrations (id, checksum) values ($1, $2)', [
          migration.id,
          migration.checksum,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`执行 ${migration.id}.up.sql 失败，这个迁移已整个撤销`, { cause: error });
      }
      done.push(migration.id);
    }
    return done;
  } finally {
    client.release();
  }
}
// endregion up

/** 撤销最近执行的一个迁移，返回它的编号。第 3 步写 */
export function migrateDown(pool: Pool, dir: string): Promise<string | null> {
  void pool;
  void dir;
  return Promise.reject(new Error('migrateDown 还没写'));
}

// region status
export interface MigrationStatus {
  id: string;
  /** applied：已执行；pending：还没执行；changed：执行过之后文件又被改了 */
  state: 'applied' | 'pending' | 'changed';
}

export async function migrationStatus(pool: Pool, dir: string): Promise<MigrationStatus[]> {
  const migrations = await loadMigrations(dir);
  const client = await pool.connect();
  try {
    const applied = await appliedMigrations(client);
    return migrations.map((m) => {
      const checksum = applied.get(m.id);
      const state =
        checksum === undefined ? 'pending' : checksum === m.checksum ? 'applied' : 'changed';
      return { id: m.id, state };
    });
  } finally {
    client.release();
  }
}
// endregion status
