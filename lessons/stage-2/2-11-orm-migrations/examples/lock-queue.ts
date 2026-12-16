// 加一列本身只要几毫秒，却能让整张表的查询都停下来：它在排队等锁，后来的查询排在它后面。
import { setTimeout as sleep } from 'node:timers/promises';
import { describeError, elapsed, startExampleDb } from './support.ts';

const db = await startExampleDb();
await db.pool.query("insert into sessions values ('ses_1', 'user_1', '你好', now(), now())");
const [report, migration, request, watcher] = await Promise.all([
  db.connect(),
  db.connect(),
  db.connect(),
  db.connect(),
]);

console.log(`PostgreSQL ${db.version}`);
console.log('第一幕：一个慢查询还没结束时加列');
// region queue
await report.query('begin');
await report.query('select count(*) from messages');
console.log(`${elapsed()} 报表：开了事务，读过 messages，还没结束`);

const alter = migration
  .query('alter table messages add column parts jsonb')
  .then(() => console.log(`${elapsed()} 迁移：加列完成`));
await sleep(200);
console.log(`${elapsed()} 迁移：alter table 已发出`);

const read = request
  .query("select count(*) from messages where session_id = 'ses_1'")
  .then(() => console.log(`${elapsed()} 普通请求：读到了`));
await sleep(200);
console.log(`${elapsed()} 普通请求：select 已发出`);
// endregion queue

const waiting = await watcher.query<{ query: string; wait_event_type: string; wait_event: string }>(
  "select left(query, 45) as query, wait_event_type, wait_event from pg_stat_activity where wait_event_type = 'Lock'",
);
for (const row of waiting.rows) {
  console.log(`${elapsed()} 在等锁：${row.query}（${row.wait_event_type} / ${row.wait_event}）`);
}
await sleep(1000);
console.log(`${elapsed()} 报表：结束事务`);
await report.query('commit');
await Promise.all([alter, read]);

console.log('第二幕：加上 lock_timeout，等不到锁就放弃，不挡住别人');
// region lock-timeout
await report.query('begin');
await report.query('select count(*) from messages');
await migration.query("set lock_timeout = '500ms'");
try {
  await migration.query('alter table messages add column summary text');
} catch (error) {
  console.log(`${elapsed()} 迁移：${describeError(error)}`);
}
// endregion lock-timeout
const quick = performance.now();
await request.query("select count(*) from messages where session_id = 'ses_1'");
console.log(`${elapsed()} 普通请求：读到了，用了 ${Math.round(performance.now() - quick)} 毫秒`);
await report.query('commit');
await db.close();
