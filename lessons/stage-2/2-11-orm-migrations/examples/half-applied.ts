// 迁移内容和执行记录不在同一个事务里：两者之间进程被杀，库已经改了，记录却没有。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { describeError, startExampleDb } from './support.ts';

const UP = 'alter table messages add column parts jsonb';

// region naive
/** 错误的写法：先执行迁移内容，再另外写一条记录 */
async function naiveUp(pool: Pool, crashBeforeRecord: boolean) {
  await pool.query('create table if not exists schema_migrations (id text primary key)');
  const done = await pool.query("select 1 from schema_migrations where id = '0002_add_parts'");
  if (done.rowCount === 1) return;
  await pool.query(UP);
  if (crashBeforeRecord) process.kill(process.pid, 'SIGKILL'); // 部署时机器被回收、进程被杀
  await pool.query("insert into schema_migrations values ('0002_add_parts')");
}
// endregion naive

if (process.argv[2] === 'child') {
  const pool = new Pool({ connectionString: process.argv[3] });
  await naiveUp(pool, true);
} else {
  const db = await startExampleDb();
  console.log('第一幕：一次发出的多条语句，中间出错，前面的也被撤销');
  try {
    await db.pool.query(
      "insert into sessions values ('ses_1', 'user_1', '一', now(), now()); select 1 / 0;",
    );
  } catch (error) {
    console.log(`   出错：${describeError(error)}`);
  }
  const count = await db.pool.query<{ n: number }>('select count(*)::int as n from sessions');
  console.log(`   sessions 里有 ${count.rows[0]!.n} 行`);

  console.log('第二幕：迁移内容执行完、写记录之前，进程被杀');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'child', db.url], {
    stdio: 'inherit',
  });
  const [, signal] = (await once(child, 'exit')) as [number | null, NodeJS.Signals | null];
  console.log(`   迁移进程结束：${signal}`);
  const column = await db.pool.query<{ n: number }>(
    "select count(*)::int as n from information_schema.columns where table_name = 'messages' and column_name = 'parts'",
  );
  const record = await db.pool.query<{ n: number }>(
    'select count(*)::int as n from schema_migrations',
  );
  console.log(
    `   parts 列：${column.rows[0]!.n === 1 ? '已经加上' : '没有'}；执行记录：${record.rows[0]!.n} 条`,
  );
  try {
    await naiveUp(db.pool, false);
  } catch (error) {
    console.log(`   重新部署，再执行一次：${describeError(error)}`);
  }
  await db.close();
}
