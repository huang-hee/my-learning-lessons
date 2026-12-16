// 两个消费者同时找「第一个排队中的任务」：for update 让后来的等着，skip locked 让它跳过、拿下一个；
// 再用一条 update 同时领，两个消费者各领到一个。
import { startExampleDb, within } from './support.ts';

const db = await startExampleDb();
for (const name of ['任务 1', '任务 2']) {
  await db.pool.query(
    "insert into jobs (kind, payload, max_attempts, run_at, created_at) values ('demo', $1, 3, now(), now())",
    [JSON.stringify({ name })],
  );
}
const [a, b] = await Promise.all([db.connect(), db.connect()]);
const pick = (lock: string) =>
  `select id, payload ->> 'name' as name from jobs where status = 'queued' order by priority desc, run_at, id limit 1 ${lock}`;
const show = (rows: { name: string }[]) => rows.map((row) => row.name).join('、') || '（没有）';

// region compare
for (const lock of ['for update', 'for update skip locked']) {
  console.log(`${lock}：`);
  await a.query('begin');
  await b.query('begin');
  const first = await a.query<{ name: string }>(pick(lock));
  console.log(`   消费者 A 选中：${show(first.rows)}（事务没结束，这一行还锁着）`);
  const second = await within(b.query<{ name: string }>(pick(lock)), 1000);
  console.log(
    `   消费者 B 选中：${second === '还在等' ? '等了 1 秒还没返回，在等 A 的行锁' : show(second.rows)}`,
  );
  await a.query('rollback');
  await b.query('rollback').catch(() => {});
}
// endregion compare

// region claim
// 「找」和「改」合成一条语句：子查询选中并锁住第一个排队中的任务，外层的 update 把它改成 running
const claim = (client: typeof a) =>
  client.query<{ name: string }>(
    `update jobs set status = 'running', attempts = attempts + 1
     where id = (
       select id from jobs
       where status = 'queued' and run_at <= now()
       order by priority desc, run_at, id
       limit 1
       for update skip locked
     )
     returning payload ->> 'name' as name`,
  );
const [byA, byB] = await Promise.all([claim(a), claim(b)]);
console.log('一条 update 领任务，两个消费者同时领：');
console.log(`   消费者 A 领到：${show(byA.rows)}；消费者 B 领到：${show(byB.rows)}`);
// endregion claim
await db.close();
