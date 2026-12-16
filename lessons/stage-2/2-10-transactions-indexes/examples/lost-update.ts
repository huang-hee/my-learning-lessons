// 丢失更新：两个请求同时给同一个用户扣额度。先看错误的写法，再看四种解法，每一幕都用两条真实的连接按时间线执行。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/lost-update.ts
import { connect, startExampleDb, waitBlocked } from './support.ts';

const db = await startExampleDb();
const A = await connect(db.url, 'A');
const B = await connect(db.url, 'B');
const reset = () => db.pool.query("DELETE FROM quotas; INSERT INTO quotas VALUES ('u1', 1)");
const left = async () =>
  (await db.pool.query<{ remaining: number }>("SELECT remaining FROM quotas WHERE user_id = 'u1'"))
    .rows[0]!.remaining;

// region check-then-write
console.log('① 先查再改：额度还剩 1，A、B 两个请求几乎同时到达');
await reset();
await A.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await B.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await A.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'"); // 读到 1，写回 1 - 1
await B.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'"); // 也读到 1，也写回 0
console.log(`   两个请求都扣成功了，额度最后是 ${await left()}：B 覆盖了 A 的写入`);
// endregion check-then-write

// region no-guard
console.log('② 原子更新但不带条件：remaining = remaining - 1');
await reset();
await A.run('BEGIN');
await A.run("UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1'");
const minus = B.start("UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1'");
await waitBlocked(db.pool, B, "UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1'");
await A.run('COMMIT');
await minus;
console.log(`   额度最后是 ${await left()}：没有 check 约束的话，B 会把它扣成 -1`);
// endregion no-guard

// region atomic
console.log('③ 解法一 原子更新：「还有没有」写进 WHERE，判断和扣减是一条语句');
await reset();
const guarded =
  "UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1' AND remaining > 0";
await A.run('BEGIN');
await A.run(guarded);
const second = B.start(guarded);
await waitBlocked(db.pool, B, guarded);
await A.run('COMMIT');
await second;
console.log(`   A 改到 1 行（扣到了），B 改到 0 行（额度用完）；额度最后是 ${await left()}`);
// endregion atomic

// region for-update
console.log('④ 解法二 SELECT … FOR UPDATE：读的时候就锁住这一行，别人要读来改得排队');
await reset();
const lockRow = "SELECT remaining FROM quotas WHERE user_id = 'u1' FOR UPDATE";
await A.run('BEGIN');
await B.run('BEGIN');
await A.run(lockRow);
const queued = B.start(lockRow);
await waitBlocked(db.pool, B, lockRow);
await A.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'");
await A.run('COMMIT');
await queued; // A 提交后才拿到锁，读到的是 0，不再扣
await B.run('COMMIT');
console.log(`   额度最后是 ${await left()}`);
// endregion for-update

// region optimistic
console.log('⑤ 解法三 乐观锁：写回时检查值还是不是读到的那个，不是就重新读');
await reset();
await A.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await B.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await A.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1' AND remaining = 1");
await B.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1' AND remaining = 1");
await B.run("SELECT remaining FROM quotas WHERE user_id = 'u1'"); // B 改到 0 行，重新读：已经用完
console.log(`   额度最后是 ${await left()}`);
// endregion optimistic

// region isolation
console.log(
  '⑥ 解法四 提高隔离级别：repeatable read 下改别人刚改过的行，数据库直接报错，整个事务重来',
);
await reset();
await A.run('BEGIN ISOLATION LEVEL REPEATABLE READ');
await B.run('BEGIN ISOLATION LEVEL REPEATABLE READ');
await A.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await B.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
await A.run("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'");
const conflict = B.start("UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'");
await waitBlocked(db.pool, B, "UPDATE quotas SET remaining = 0 WHERE user_id = 'u1'");
await A.run('COMMIT');
await conflict;
await B.run('ROLLBACK');
await B.run("SELECT remaining FROM quotas WHERE user_id = 'u1'"); // 重来一遍：已经用完
console.log(`   额度最后是 ${await left()}`);
// endregion isolation

await A.end();
await B.end();
await db.close();
