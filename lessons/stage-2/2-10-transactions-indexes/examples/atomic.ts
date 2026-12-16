// 事务的原子性：一组写入要么全部生效，要么全部不生效。再看事务里一条语句出错之后会怎样。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/atomic.ts
import { connect, startExampleDb } from './support.ts';

const db = await startExampleDb();
const A = await connect(db.url, 'A');
const reset = () =>
  db.pool.query("DELETE FROM quotas; INSERT INTO quotas VALUES ('u1', 3), ('u2', 0)");
const balances = async () =>
  (
    await db.pool.query<{ user_id: string; remaining: number }>(
      'SELECT * FROM quotas ORDER BY user_id',
    )
  ).rows
    .map((row) => `${row.user_id}=${row.remaining}`)
    .join('，');

// region transfer
console.log('① 不用事务：u1 转 5 次额度给 u2，先加后减，减的时候违反了 check 约束');
await reset();
await A.run("UPDATE quotas SET remaining = remaining + 5 WHERE user_id = 'u2'");
await A.run("UPDATE quotas SET remaining = remaining - 5 WHERE user_id = 'u1'");
console.log(`   结果：${await balances()}（凭空多出了 5 次）`);

console.log('② 放进一个事务：出错后回滚，两条都不生效');
await reset();
await A.run('BEGIN');
await A.run("UPDATE quotas SET remaining = remaining + 5 WHERE user_id = 'u2'");
await A.run("UPDATE quotas SET remaining = remaining - 5 WHERE user_id = 'u1'");
await A.run('ROLLBACK');
console.log(`   结果：${await balances()}`);
// endregion transfer

// region aborted
console.log('③ 事务里一条语句出错之后，后面的语句都被拒绝，COMMIT 也变成了回滚');
await reset();
await A.run('BEGIN');
await A.run("UPDATE quotas SET remaining = remaining + 1 WHERE user_id = 'u2'");
await A.run('SELECT 1 / 0');
await A.run("UPDATE quotas SET remaining = remaining + 1 WHERE user_id = 'u2'");
await A.run('COMMIT');
console.log(`   结果：${await balances()}`);
// endregion aborted

await A.end();
await db.close();
