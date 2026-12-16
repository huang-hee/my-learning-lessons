// 约束是最后一道防线：违反约束的写入被数据库拒绝，错误码告诉你是哪一种。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/constraints.ts
import { describeError, startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;
const at = '2026-01-02T03:04:05.678Z';

async function attempt(label: string, sql: string, values: unknown[]) {
  try {
    await pool.query(sql, values);
    console.log(`   ${label}：成功`);
  } catch (error) {
    console.log(`   ${label}：${describeError(error)}`);
  }
}

// region attempts
const session =
  'INSERT INTO sessions (id, owner_id, title, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)';
const message =
  'INSERT INTO messages (id, session_id, role, content, created_at) VALUES ($1, $2, $3, $4, $5)';

console.log('① 合规的数据');
await attempt('新建会话 ses_1', session, ['ses_1', 'user_1', '第一个会话', at]);
await attempt('给 ses_1 加一条消息', message, ['msg_1', 'ses_1', 'user', '你好', at]);

console.log('② 违反约束的数据');
await attempt('主键重复', session, ['ses_1', 'user_1', '又一个', at]);
await attempt('非空：owner_id 为 NULL', session, ['ses_2', null, '标题', at]);
await attempt('检查：标题只有空格', session, ['ses_3', 'user_1', '   ', at]);
await attempt('检查：role 是 system', message, ['msg_2', 'ses_1', 'system', '你好', at]);
await attempt('外键：会话不存在', message, ['msg_3', 'ses_404', 'user', '你好', at]);

console.log('③ 删除会话，消息跟着删除（on delete cascade）');
await pool.query('DELETE FROM sessions WHERE id = $1', ['ses_1']);
const left = await pool.query<{ count: string }>('SELECT count(*) FROM messages');
console.log(`   删除 ses_1 之后 messages 还剩 ${left.rows[0]!.count} 行`);
// endregion attempts

await db.close();
