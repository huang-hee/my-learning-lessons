// SQL 注入：把用户输入拼进 SQL 字符串，输入就能改写这条 SQL。示例库是临时的，运行完就删掉。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/injection.ts
import type { QueryResult } from 'pg';
import { describeError, startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;
await pool.query(`
  INSERT INTO sessions (id, owner_id, title, created_at, updated_at) VALUES
    ('ses_mine', 'user_1', '我的会话', now(), now()),
    ('ses_yours', 'user_2', '别人的会话', now(), now());
  INSERT INTO messages (id, session_id, role, content, created_at) VALUES
    ('msg_1', 'ses_mine', 'user', '我的消息', now()),
    ('msg_2', 'ses_yours', 'user', '别人的秘密', now())`);

// region concat
async function listMessagesUnsafe(sessionId: string) {
  const sql = `SELECT id, content FROM messages WHERE session_id = '${sessionId}' ORDER BY id`;
  console.log(`   拼出来的 SQL：${sql}`);
  const result: unknown = await pool.query(sql);
  // 不带参数时，一个字符串里可以有多条语句，pg 返回每条语句的结果组成的数组
  const first = (Array.isArray(result) ? result[0] : result) as QueryResult<{ content: string }>;
  return first.rows;
}
// endregion concat

// region params
async function listMessagesSafe(sessionId: string) {
  const sql = 'SELECT id, content FROM messages WHERE session_id = $1 ORDER BY id';
  return (await pool.query<{ id: string; content: string }>(sql, [sessionId])).rows;
}
// endregion params

const contents = (rows: { content: string }[]) =>
  rows.map((row) => row.content).join('、') || '（没有）';
const count = async () =>
  (await pool.query<{ n: string }>('SELECT count(*) AS n FROM messages')).rows[0]!.n;

// region attacks
const readAll = "ses_none' OR '1'='1";
const deleteAll = "ses_none'; DELETE FROM messages; --";

console.log(`① 拼字符串，输入 ${readAll}`);
console.log(`   查到：${contents(await listMessagesUnsafe(readAll))}`);
console.log(`② 拼字符串，输入 ${deleteAll}`);
console.log(`   查到：${contents(await listMessagesUnsafe(deleteAll))}`);
console.log(`   messages 表还剩 ${await count()} 行`);
// endregion attacks

await pool.query(`INSERT INTO messages VALUES ('msg_1', 'ses_mine', 'user', '我的消息', now()),
  ('msg_2', 'ses_yours', 'user', '别人的秘密', now())`);
console.log('（把两条消息重新插回去）');
console.log(`③ 参数化查询，同样两个输入`);
console.log(`   输入 ${readAll}，查到：${contents(await listMessagesSafe(readAll))}`);
console.log(`   输入 ${deleteAll}，查到：${contents(await listMessagesSafe(deleteAll))}`);
console.log(`   messages 表还剩 ${await count()} 行`);
console.log('④ 参数化查询里塞两条语句会怎样');
try {
  await pool.query('SELECT $1::text; DELETE FROM messages', ['x']);
} catch (error) {
  console.log(`   ${describeError(error)}`);
}

await db.close();
