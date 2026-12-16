// 死锁：两个事务按相反的顺序锁两行，互相等对方。再看按同一顺序加锁时怎样。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/deadlock.ts
import { connect, startExampleDb, waitBlocked } from './support.ts';

const db = await startExampleDb();
const A = await connect(db.url, 'A');
const B = await connect(db.url, 'B');
const add = (user: string) =>
  `UPDATE quotas SET remaining = remaining + 1 WHERE user_id = '${user}'`;

// region opposite-order
console.log('① A 先改 u1 再改 u2，B 先改 u2 再改 u1');
await db.pool.query("INSERT INTO quotas VALUES ('u1', 10), ('u2', 10)");
await A.run('BEGIN');
await B.run('BEGIN');
await A.run(add('u1'));
await B.run(add('u2'));
const aWaits = A.start(add('u2'));
await waitBlocked(db.pool, A, add('u2'));
const started = performance.now();
await B.run(add('u1')); // B 也去等 A：成环了
await aWaits;
console.log(
  `   （数据库约 ${((performance.now() - started) / 1000).toFixed(1)} 秒后发现死锁，中止了其中一个）`,
);
await A.run('ROLLBACK');
await B.run('COMMIT');
// endregion opposite-order

// region same-order
console.log('② 两个事务都按编号从小到大加锁：后来的那个只是排队，不会成环');
await A.run('BEGIN');
await B.run('BEGIN');
await A.run(add('u1'));
const bWaits = B.start(add('u1'));
await waitBlocked(db.pool, B, add('u1'));
await A.run(add('u2'));
await A.run('COMMIT');
await bWaits;
await B.run(add('u2'));
await B.run('COMMIT');
// endregion same-order

await A.end();
await B.end();
await db.close();
