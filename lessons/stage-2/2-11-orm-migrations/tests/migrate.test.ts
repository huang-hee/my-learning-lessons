import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as MigrateModule from '../solution/src/migrate.ts';
import {
  call,
  check,
  copyMigrations,
  describeError,
  lessonDir,
  startDatabases,
  target,
  targetFile,
  waitUntil,
  within,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { migrateUp, migrateDown, migrationStatus } = (await import(
  targetFile('src/migrate.ts')
)) as typeof MigrateModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

const fixtures = (name: string) => join(lessonDir, 'tests', 'fixtures', name);

/** 一个空库加一份可以随意改的迁移目录；gate 表不归迁移管，basic 的 0002 每执行一次给它加 1 */
async function withSetup(
  fixture: string,
  run: (db: TestDatabase, dir: string) => Promise<void>,
): Promise<void> {
  const db = await databases.fresh();
  const copy = await copyMigrations(fixtures(fixture));
  try {
    await db.pool.query('create table gate (id integer primary key, hits integer not null)');
    await db.pool.query('insert into gate values (1, 0)');
    await run(db, copy.dir);
  } finally {
    await db.close();
    await copy.remove();
  }
}

async function scalar(pool: Pool | Client, sql: string): Promise<unknown> {
  const result = await pool.query<{ value: unknown }>(sql);
  return result.rows[0]?.value;
}

const tableExists = async (pool: Pool, name: string) =>
  (await scalar(pool, `select to_regclass('${name}') is not null as value`)) === true;

async function statusText(pool: Pool, dir: string): Promise<string> {
  const states = await call('migrationStatus', () => migrationStatus(pool, dir));
  return states.map((s) => `${s.id} ${s.state}`).join('，');
}

/** 迁移函数最多等 10 秒：没释放锁、死等时给出说明而不是卡住 */
async function runUp(pool: Pool, dir: string, what = 'migrateUp'): Promise<string[]> {
  const outcome = await within(migrateUp(pool, dir), 10_000);
  check(
    !outcome.hung,
    `${what} 10 秒内没有返回`,
    '执行完迁移后返回',
    '一直没有返回，可能在等一把没释放的锁',
  );
  if ('error' in outcome) {
    throw new Error(
      `调用 ${what} 时抛出了错误\n期望：正常返回\n实际：${describeError(outcome.error)}`,
    );
  }
  return outcome.value!;
}

const FIRST = '按文件名顺序执行全部迁移，再执行一次什么都不做';

/** 后面几条要求都建立在「记下执行过哪些」上：在另一个空库里先试一下，不行就提示先满足第一条 */
async function requireRecording(): Promise<void> {
  let works = false;
  await withSetup('basic', async (db, dir) => {
    try {
      await migrateUp(db.pool, dir);
      const second = await within(migrateUp(db.pool, dir), 10_000);
      const states = await migrationStatus(db.pool, dir);
      works =
        Array.isArray(second.value) &&
        second.value.length === 0 &&
        states.every((s) => s.state === 'applied');
    } catch {
      works = false;
    }
  });
  check(
    works,
    `这条要求建立在迁移记录上，先满足「${FIRST}」`,
    '执行过的迁移有记录、不会重复执行',
    '还没有',
  );
}

test(FIRST, async () => {
  await withSetup('basic', async (db, dir) => {
    const first = await runUp(db.pool, dir);
    check(
      first.join('、') === '0001_notes、0002_add_tag、0010_add_index',
      '第一次 migrateUp 应按文件名顺序执行全部 3 个迁移，并返回执行了哪些',
      '0001_notes、0002_add_tag、0010_add_index',
      first.join('、') || '（空数组）',
    );
    const status = await statusText(db.pool, dir);
    check(
      status === '0001_notes applied，0002_add_tag applied，0010_add_index applied',
      'migrationStatus 应列出每个迁移，执行过的状态是 applied',
      '0001_notes applied，0002_add_tag applied，0010_add_index applied',
      status,
    );
    const second = await runUp(db.pool, dir, '第二次 migrateUp');
    const hits = await scalar(db.pool, 'select hits as value from gate');
    check(
      second.length === 0 && hits === 1,
      '再执行一次 migrateUp 应什么都不做：已经执行过的迁移要跳过（迁移记录表里查得到的就不再执行）',
      '第二次返回空数组，0002 只执行过 1 次',
      `第二次返回 [${second.join('、')}]，0002 执行了 ${String(hits)} 次`,
    );
  });
});

test('迁移中途出错：它的改动全部撤销、不留记录；修好文件后再执行，从出错的那个接着做', async () => {
  await requireRecording();
  await withSetup('broken', async (db, dir) => {
    const outcome = await within(migrateUp(db.pool, dir), 10_000);
    check(!outcome.hung, 'migrateUp 10 秒内没有返回', '报错返回', '一直没有返回');
    check(
      'error' in outcome,
      '0002_bad.up.sql 的最后一句违反主键约束，migrateUp 应抛出错误',
      '抛出错误',
      '正常返回了',
    );
    // 所有迁移放在一个事务里时，出错连 0001 也一起撤销了：先把这种情况单独说清楚
    if (!(await tableExists(db.pool, 'notes'))) {
      check(
        false,
        '第 2 个迁移出错后，第 1 个迁移的改动也被撤销了：每个迁移要单独一个事务，出错只撤销出错的那一个，前面已经成功的保留',
        'notes 表还在，0001_notes applied',
        `notes 表不在了，迁移状态：${await statusText(db.pool, dir)}`,
      );
    }
    const leftovers = [
      (await tableExists(db.pool, 'tags')) ? '建了 tags 表' : '',
      (await scalar(db.pool, 'select count(*)::int as value from notes')) === 2
        ? 'notes 多了第 2 行'
        : '',
    ].filter(Boolean);
    check(
      leftovers.length === 0,
      '出错的迁移里，出错之前那几句的改动也要撤销：整个迁移放在一个事务里',
      '没有 tags 表，notes 只有 0001 插入的 1 行',
      leftovers.join('，'),
    );
    const status = await statusText(db.pool, dir);
    check(
      status === '0001_notes applied，0002_bad pending',
      '出错的迁移不留执行记录，出错之前已经成功的迁移保留',
      '0001_notes applied，0002_bad pending',
      status,
    );
    await writeFile(
      join(dir, '0002_bad.up.sql'),
      "create table tags (name text primary key);\ninsert into tags values ('a');\n",
    );
    const fixed = await runUp(db.pool, dir, '修好文件后的 migrateUp');
    check(
      fixed.join('、') === '0002_bad',
      '修好 0002_bad.up.sql 后再执行，只执行还没成功的 0002_bad',
      '[0002_bad]',
      `[${fixed.join('、')}]`,
    );
  });
  await checkKilledBeforeRecord();
});

const waitingOnLock = async (watcher: Client, name: string) =>
  Number(
    await scalar(
      watcher,
      `select count(*)::int as value from pg_stat_activity where application_name = '${name}' and wait_event_type = 'Lock'`,
    ),
  ) > 0;

const connected = async (watcher: Client, name: string) =>
  Number(
    await scalar(
      watcher,
      `select count(*)::int as value from pg_stat_activity where application_name = '${name}'`,
    ),
  ) > 0;

/** 迁移内容执行完、还没写进记录时进程被杀（部署时容器被停掉）：库里不能留下这个迁移的改动 */
async function checkKilledBeforeRecord(): Promise<void> {
  await withSetup('basic', async (db, dir) => {
    await runUp(db.pool, dir);
    // 记录表由被测代码自己建，名字不限：除了迁移建的 notes 和判题建的 gate，剩下的都是
    const tables = await db.pool.query<{ name: string }>(
      "select quote_ident(tablename) as name from pg_tables where schemaname = 'public' and tablename not in ('notes', 'gate')",
    );
    await writeFile(join(dir, '0011_more.up.sql'), 'alter table notes add column extra text;\n');
    const holder = await db.connect();
    const watcher = await db.connect();
    // 另一条连接锁住记录表：读记录照常，写记录要等。子进程执行完迁移内容、卡在写记录上时杀掉它
    await holder.query('begin');
    for (const { name } of tables.rows) await holder.query(`lock table ${name} in share mode`);
    const name = 'migrate_killed';
    const child = spawnUp(db.url, dir, name, true);
    try {
      await waitUntil(
        async () => child.exitCode !== undefined || (await waitingOnLock(watcher, name)),
        20_000,
      );
      child.kill();
      await child.exited;
      // 进程没了，它的连接由数据库发现断开、回滚没提交的事务；等这些连接都消失再放开记录表
      await waitUntil(async () => !(await connected(watcher, name)), 10_000);
    } finally {
      await holder.query('rollback');
    }
    await waitUntil(async () => !(await connected(watcher, name)), 10_000);
    const extra = await scalar(
      watcher,
      "select count(*)::int as value from information_schema.columns where table_schema = 'public' and table_name = 'notes' and column_name = 'extra'",
    );
    const state = (await call('migrationStatus', () => migrationStatus(db.pool, dir))).find(
      (s) => s.id === '0011_more',
    )?.state;
    check(
      extra === 0,
      '迁移内容执行完、写记录之前进程被杀，库已经改了却没有记录，下次部署会再执行一遍：begin、迁移内容、写记录、commit 要在同一条连接上',
      '进程被杀后，0011_more 的改动（notes 的 extra 列）不在库里',
      `notes 多了 extra 列，0011_more 的状态是 ${state ?? '（没有）'}`,
    );
  });
}

test('已经执行过的迁移文件被改动后，migrateUp 报错并指出是哪个文件，一个迁移都不执行', async () => {
  await requireRecording();
  await withSetup('basic', async (db, dir) => {
    await rm(join(dir, '0010_add_index.up.sql'));
    await runUp(db.pool, dir);
    await writeFile(
      join(dir, '0001_notes.up.sql'),
      'create table notes (id integer primary key);\n',
    );
    await writeFile(
      join(dir, '0010_add_index.up.sql'),
      'create index notes_tag_idx on notes (tag);\n',
    );
    const outcome = await within(migrateUp(db.pool, dir), 10_000);
    check(!outcome.hung, 'migrateUp 10 秒内没有返回', '报错返回', '一直没有返回');
    check(
      'error' in outcome,
      '0001_notes.up.sql 执行过之后被改了，migrateUp 应报错：表结构已经和文件对不上了',
      '抛出错误',
      `正常返回 [${(outcome.value ?? []).join('、')}]`,
    );
    const message = describeError(outcome.error);
    check(
      message.includes('0001_notes'),
      '报错信息里要写出被改动的文件，方便找',
      '包含「0001_notes」',
      message,
    );
    check(
      !(await tableExists(db.pool, 'notes_tag_idx')),
      '发现有文件被改过时，一个迁移都不执行（先检查全部校验和，再开始执行）',
      '0010_add_index 没有执行',
      '0010_add_index 已经执行了',
    );
    const status = await statusText(db.pool, dir);
    check(
      status.startsWith('0001_notes changed'),
      'migrationStatus 应把被改过的迁移标成 changed',
      '0001_notes changed，……',
      status,
    );
  });
});

/**
 * 一个子进程：用被测代码的 migrateUp 执行迁移。application_name 用来在 pg_stat_activity 里认出它。
 * toBeKilled 为 true 时：子进程的连接每 50 毫秒查一次客户端还在不在，进程被杀时，
 * 卡在等锁的语句也能马上被数据库发现、回滚，不用等锁放开；pool.query 每次都用一条新连接
 */
function spawnUp(url: string, dir: string, name: string, toBeKilled = false) {
  const address = new URL(url);
  address.searchParams.set('application_name', name);
  if (toBeKilled) address.searchParams.set('options', '-c client_connection_check_interval=50');
  const child = spawn(
    process.execPath,
    [
      join(lessonDir, 'tests', 'fixtures', 'run-up.ts'),
      target,
      address.toString(),
      dir,
      ...(toBeKilled ? ['any-connection'] : []),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  let exitCode: number | null | undefined;
  const exited = once(child, 'exit').then(([code]) => {
    exitCode = code as number | null;
  });
  return {
    name,
    exited,
    get exitCode() {
      return exitCode;
    },
    get output() {
      return output.trim();
    },
    kill: () => child.kill('SIGKILL'),
  };
}

test('两个进程同时执行 migrateUp：每个迁移只执行一次，两个都等迁移做完才返回，结束后不留着锁', async () => {
  await requireRecording();
  await withSetup('basic', async (db, dir) => {
    // 先锁住 gate 的那一行：拿到锁的进程执行到 0002 时会卡住，另一个进程这时也已经开始了
    const holder = await db.connect();
    const watcher = await db.connect();
    await holder.query('begin');
    await holder.query('select * from gate where id = 1 for update');
    const a = spawnUp(db.url, dir, 'migrate_a');
    const b = spawnUp(db.url, dir, 'migrate_b');
    try {
      // 等两个进程各自卡在某个锁上（行锁或咨询锁），或者已经结束
      const settled = async (name: string, exited: boolean) =>
        exited ||
        Number(
          await scalar(
            watcher,
            `select count(*)::int as value from pg_stat_activity where application_name = '${name}' and wait_event_type = 'Lock'`,
          ),
        ) > 0;
      const ready = await waitUntil(
        async () =>
          (await settled('migrate_a', a.exitCode !== undefined)) &&
          (await settled('migrate_b', b.exitCode !== undefined)),
        20_000,
      );
      if (!ready) {
        const activity = await watcher.query<{
          name: string;
          state: string;
          wait: string | null;
          query: string;
        }>(
          "select application_name as name, state, wait_event_type || '/' || wait_event as wait, left(query, 60) as query from pg_stat_activity where application_name like 'migrate_%' order by 1",
        );
        check(
          false,
          '两个进程启动后，20 秒内应各自卡在某个锁上（等咨询锁，或者执行到 0002 时等 gate 的行锁），或者已经结束',
          '都在等锁或已结束',
          activity.rows
            .map(
              (r) => `${r.name}：${r.state}${r.wait === null ? '' : `，等 ${r.wait}`}，${r.query}`,
            )
            .join('；') || '两个进程都没有连上数据库',
        );
      }
      const early = [a, b].filter((p) => p.exitCode !== undefined);
      const crashed = early.filter((p) => p.exitCode !== 0);
      check(
        crashed.length === 0,
        '两个进程同时执行时有一个报错了：拿到咨询锁之后，再建记录表、读迁移记录、执行迁移，整个过程都在锁里',
        '两个进程都不报错',
        crashed.map((p) => `${p.name}：${p.output || '（没有输出）'}`).join('；'),
      );
      check(
        early.length === 0,
        '一个进程正在执行迁移时，另一个进程要等它做完再返回：它返回时，应用会以为表结构已经是最新的',
        '两个进程都还在等',
        early.map((p) => `${p.name} 已经结束：${p.output || '（没有输出）'}`).join('；'),
      );
      await holder.query('commit');
      const finished = await within(Promise.all([a.exited, b.exited]), 20_000);
      check(!finished.hung, '放开 gate 之后，两个进程应在 20 秒内结束', '都结束', '还有进程没结束');
      const failed = [a, b].filter((p) => p.exitCode !== 0);
      check(
        failed.length === 0,
        '两个进程都应成功结束：后拿到锁的那个，读到的迁移记录里已经全有了，什么都不用做',
        '退出码都是 0',
        failed.map((p) => `${p.name}：${p.output || '（没有输出）'}`).join('；'),
      );
      const hits = await scalar(db.pool, 'select hits as value from gate');
      check(hits === 1, '0002 只应执行 1 次', '执行 1 次', `执行了 ${String(hits)} 次`);
      // 同一个进程里调用：返回后不应还拿着咨询锁（加锁、解锁不在同一条连接上时，锁会留在连接池里）
      await writeFile(join(dir, '0011_more.up.sql'), 'alter table notes add column extra text;\n');
      await runUp(db.pool, dir);
      const locks = await scalar(
        watcher,
        `select count(*)::int as value from pg_locks l join pg_database d on d.oid = l.database where l.locktype = 'advisory' and d.datname = current_database()`,
      );
      check(
        locks === 0,
        'migrateUp 返回之后，咨询锁应已释放：加锁、迁移、解锁要在同一条连接上，解锁之后再把连接还回池里',
        '没有咨询锁',
        `还有 ${String(locks)} 把咨询锁`,
      );
    } finally {
      a.kill();
      b.kill();
      await Promise.all([a.exited, b.exited]);
    }
  });
}, 60_000);

test('down 撤销最近一个迁移，回到上一版：数据还在、能正常读写，可以再 up 回来；没有 down 文件时报错，什么都不改', async () => {
  await requireRecording();
  await withSetup('basic', async (db, dir) => {
    await rm(join(dir, '0010_add_index.up.sql'));
    await runUp(db.pool, dir);
    const reverted = await within(migrateDown(db.pool, dir), 10_000);
    check(!reverted.hung, 'migrateDown 10 秒内没有返回', '返回', '一直没有返回');
    if ('error' in reverted) {
      throw new Error(
        `调用 migrateDown 时抛出了错误\n期望：撤销 0002_add_tag\n实际：${describeError(reverted.error)}`,
      );
    }
    check(
      reverted.value === '0002_add_tag',
      'migrateDown 应撤销最近执行的迁移并返回它的编号',
      '0002_add_tag',
      String(reverted.value),
    );
    const status = await statusText(db.pool, dir);
    check(
      status === '0001_notes applied，0002_add_tag pending',
      '撤销后，这个迁移的记录要删掉',
      '0001_notes applied，0002_add_tag pending',
      status,
    );
    const hasTag = await scalar(
      db.pool,
      "select count(*)::int as value from information_schema.columns where table_name = 'notes' and column_name = 'tag'",
    );
    check(
      hasTag === 0,
      '撤销 0002 要执行它的 down 文件，删掉 tag 列',
      '没有 tag 列',
      '还有 tag 列',
    );
    await call('撤销后往 notes 插入一行', () =>
      db.pool.query("insert into notes values (2, '撤销之后写的')"),
    );
    const again = await runUp(db.pool, dir, '撤销后再次 migrateUp');
    check(
      again.join('、') === '0002_add_tag',
      '撤销之后再 up，应重新执行 0002',
      '[0002_add_tag]',
      `[${again.join('、')}]`,
    );
    await writeFile(
      join(dir, '0010_add_index.up.sql'),
      'create index notes_tag_idx on notes (tag);\n',
    );
    await runUp(db.pool, dir);
    const blocked = await within(migrateDown(db.pool, dir), 10_000);
    check(
      'error' in blocked,
      '0010_add_index 没有 .down.sql，不能撤销，migrateDown 应报错',
      '抛出错误',
      blocked.hung ? '一直没有返回' : `返回了 ${String(blocked.value)}`,
    );
    const after = await statusText(db.pool, dir);
    check(
      after.endsWith('0010_add_index applied') && (await tableExists(db.pool, 'notes_tag_idx')),
      '不能撤销时什么都不改：记录和索引都还在',
      '0010_add_index 仍是 applied，索引还在',
      after,
    );
  });
});
