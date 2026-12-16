// 隔离级别：同一个事务里两次读同一行，中间别人改了它，各级别能看到什么；写偏斜在哪一级被挡住。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/isolation.ts
import { connect, startExampleDb } from './support.ts';

const db = await startExampleDb();
const A = await connect(db.url, 'A');
const B = await connect(db.url, 'B');

// region reread
for (const level of ['READ COMMITTED', 'REPEATABLE READ']) {
  console.log(`① ${level}：A 读了两次，中间 B 改了这一行并提交`);
  await db.pool.query("DELETE FROM quotas; INSERT INTO quotas VALUES ('u1', 5)");
  await A.run(`BEGIN ISOLATION LEVEL ${level}`);
  await A.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
  await B.run("UPDATE quotas SET remaining = 4 WHERE user_id = 'u1'"); // 不在事务里，立即提交
  await A.run("SELECT remaining FROM quotas WHERE user_id = 'u1'");
  await A.run('COMMIT');
}
// endregion reread

// region write-skew
const countSql = "SELECT count(*) AS sessions FROM sessions WHERE owner_id = 'u1'";
const insert = (id: string) =>
  `INSERT INTO sessions VALUES ('${id}', 'u1', '新会话', now(), now())`;
for (const level of ['REPEATABLE READ', 'SERIALIZABLE']) {
  console.log(`② ${level}：每人最多 3 个会话，已经有 2 个，A、B 各自先数再建`);
  await db.pool.query(
    "DELETE FROM sessions; INSERT INTO sessions VALUES ('ses_1', 'u1', '一', now(), now()), ('ses_2', 'u1', '二', now(), now())",
  );
  await A.run(`BEGIN ISOLATION LEVEL ${level}`);
  await B.run(`BEGIN ISOLATION LEVEL ${level}`);
  await A.run(countSql);
  await B.run(countSql);
  await A.run(insert('ses_a'));
  await B.run(insert('ses_b'));
  await A.run('COMMIT');
  await B.run('COMMIT');
  const total = await db.pool.query<{ n: string }>(
    "SELECT count(*) AS n FROM sessions WHERE owner_id = 'u1'",
  );
  console.log(`   最后 u1 有 ${total.rows[0]!.n} 个会话`);
}
// endregion write-skew

await A.end();
await B.end();
await db.close();
