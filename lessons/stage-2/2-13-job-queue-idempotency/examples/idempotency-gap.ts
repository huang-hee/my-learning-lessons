// 幂等记录和业务写入不在同一个事务里会出什么错：两种写错的方式，再对照正确的写法。
import type { Pool } from 'pg';
import { generateTitle, type GenerateTitlePayload } from '../solution/src/handlers.ts';
import { consumeQuota } from '../solution/src/quota.ts';
import { describeError, startExampleDb, type ExampleDb } from './support.ts';

const payload: GenerateTitlePayload = {
  sessionId: 'ses_1',
  userId: 'user_1',
  idempotencyKey: 'title:ses_1',
};
const model = () => Promise.resolve('PostgreSQL 索引入门');

// region check-then-act
/** 写法一：先查有没有处理过，没有就处理，最后记下来。三步各自提交 */
async function checkThenAct(pool: Pool) {
  const seen = await pool.query('select 1 from idempotency_keys where key = $1', [
    payload.idempotencyKey,
  ]);
  if (seen.rowCount === 1) return 'duplicate';
  if (!(await consumeQuota(pool, payload.userId))) throw new Error('额度用完了');
  await pool.query("update sessions set title = 'PostgreSQL 索引入门' where id = 'ses_1'");
  await pool.query('insert into idempotency_keys values ($1, now()) on conflict do nothing', [
    payload.idempotencyKey,
  ]);
  return 'done';
}
// endregion check-then-act

// region record-first
/** 写法二：先单独把幂等键记下来（提交了），再处理 */
async function recordFirst(pool: Pool) {
  const inserted = await pool.query(
    'insert into idempotency_keys values ($1, now()) on conflict do nothing',
    [payload.idempotencyKey],
  );
  if (inserted.rowCount === 0) return 'duplicate';
  if (!(await consumeQuota(pool, payload.userId))) throw new Error('额度用完了');
  await pool.query("update sessions set title = 'PostgreSQL 索引入门' where id = 'ses_1'");
  return 'done';
}
// endregion record-first

async function reset(db: ExampleDb, quota: number) {
  await db.pool.query('truncate idempotency_keys, quotas, messages, sessions');
  await db.pool.query("insert into sessions values ('ses_1', 'user_1', '新会话', now(), now())");
  await db.pool.query("insert into quotas values ('user_1', $1)", [quota]);
}
async function state(db: ExampleDb) {
  const q = await db.pool.query<{ remaining: number }>(
    "select remaining from quotas where user_id = 'user_1'",
  );
  const s = await db.pool.query<{ title: string }>("select title from sessions where id = 'ses_1'");
  return `额度剩 ${q.rows[0]!.remaining}，标题「${s.rows[0]!.title}」`;
}

/** 同一个任务同时投递 5 次。先锁住额度行，等 5 次都走到扣额度这一步再放开，让交错每次都出现 */
async function deliverFiveTimes(db: ExampleDb, handle: () => Promise<string>) {
  const gate = await db.connect();
  await gate.query("begin; select * from quotas where user_id = 'user_1' for update");
  const runs = Array.from({ length: 5 }, () =>
    handle().catch((error: unknown) => `出错 ${describeError(error)}`),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  await gate.query('commit');
  return (await Promise.all(runs)).join('、');
}

const db = await startExampleDb();
console.log('第一幕：先查再做，同一个任务同时投递 5 次（额度 10）');
await reset(db, 10);
console.log(`   结果：${await deliverFiveTimes(db, () => checkThenAct(db.pool))}`);
console.log(`   ${await state(db)}`);

console.log('第二幕：先单独记下幂等键，再处理。额度是 0，处理失败；补上额度后重新投递');
await reset(db, 0);
console.log(
  `   第一次：${await recordFirst(db.pool).catch((error: unknown) => `出错 ${describeError(error)}`)}`,
);
await db.pool.query("update quotas set remaining = 1 where user_id = 'user_1'");
console.log(`   补上额度后重新投递：${await recordFirst(db.pool)}`);
console.log(`   ${await state(db)}`);

console.log('第三幕：幂等记录和业务写入在同一个事务里（参考答案的 generateTitle）');
await reset(db, 10);
console.log(
  `   同时投递 5 次：${await deliverFiveTimes(db, () => generateTitle({ pool: db.pool, model }, payload))}`,
);
console.log(`   ${await state(db)}`);
await reset(db, 0);
console.log(
  `   额度是 0：${await generateTitle({ pool: db.pool, model }, payload).catch((error: unknown) => `出错 ${describeError(error)}`)}`,
);
await db.pool.query("update quotas set remaining = 1 where user_id = 'user_1'");
console.log(`   补上额度后重新投递：${await generateTitle({ pool: db.pool, model }, payload)}`);
console.log(`   ${await state(db)}`);
await db.close();
