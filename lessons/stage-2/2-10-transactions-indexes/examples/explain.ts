// 索引：50 万条消息里取一个会话最近的 50 条，加索引前后的执行计划和用时；再看几种用不上索引的情况和写入的代价。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/explain.ts（造数据要十几秒）
import { RECENT_MESSAGES } from '../solution/src/slow-queries.ts';
import { startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;

console.log('造数据：2 万个会话、50 万条消息，其中 ses_long 有 5000 条……');
await pool.query(`
  INSERT INTO sessions (id, owner_id, title, created_at, updated_at)
  SELECT 'ses_' || g, 'user_' || (g % 1000), '会话 ' || g,
         timestamptz '2026-01-01' + g * interval '1 minute', timestamptz '2026-01-01' + g * interval '1 minute'
  FROM generate_series(1, 20000) AS g;
  INSERT INTO sessions VALUES ('ses_long', 'user_1', '长会话', '2026-01-01', '2026-01-01');
  INSERT INTO messages (id, session_id, role, content, created_at)
  SELECT 'msg_' || g, 'ses_' || (g % 20000 + 1), CASE WHEN g % 2 = 0 THEN 'user' ELSE 'assistant' END,
         repeat('消息内容', 10), timestamptz '2026-01-01' + g * interval '1 second'
  FROM generate_series(1, 495000) AS g;
  INSERT INTO messages (id, session_id, role, content, created_at)
  SELECT 'msg_long_' || g, 'ses_long', 'user', repeat('长会话', 10), timestamptz '2026-03-01' + g * interval '1 second'
  FROM generate_series(1, 5000) AS g;
  ANALYZE`);

// region explain
async function explainAnalyze(sql: string, values: readonly unknown[]): Promise<string[]> {
  const result = await pool.query<{ 'QUERY PLAN': string }>(
    `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) ${sql}`,
    [...values],
  );
  return result.rows.map((row) => row['QUERY PLAN']);
}

async function show(title: string, sql: string, values: readonly unknown[], full = false) {
  const lines = await explainAnalyze(sql, values);
  console.log(title);
  const picked = full ? lines : lines.filter((line) => /Scan|Sort|Execution Time/.test(line));
  for (const line of picked) console.log(`   ${line}`);
}
// endregion explain

// region before-after
const recent = [RECENT_MESSAGES, ['ses_long', 50]] as const;
await show('① 没有索引', ...recent, true);
await pool.query('CREATE INDEX messages_session_idx ON messages (session_id); ANALYZE messages');
await show('② 只有 (session_id) 的索引', ...recent);
await pool.query('DROP INDEX messages_session_idx');
await pool.query(
  'CREATE INDEX messages_recent_idx ON messages (session_id, created_at, id); ANALYZE messages',
);
await show('③ (session_id, created_at, id) 复合索引', ...recent, true);
// endregion before-after

// region pitfalls
console.log('④ 有了索引也用不上的几种情况');
await show(
  '   对列做了运算：WHERE lower(session_id) = $1',
  'SELECT id FROM messages WHERE lower(session_id) = $1 ORDER BY created_at DESC, id DESC LIMIT 50',
  ['ses_long'],
);
await show(
  '   跳过了第一列：WHERE created_at > $1（索引的第一列是 session_id）',
  'SELECT id FROM messages WHERE created_at > $1 ORDER BY created_at LIMIT 50',
  ['2026-03-01'],
);
await pool.query('CREATE INDEX messages_role_idx ON messages (role); ANALYZE messages');
await show(
  '   条件筛不掉多少行：WHERE role = $1（一半的消息是 user）',
  'SELECT count(*) FROM messages WHERE role = $1',
  ['user'],
);
await pool.query('DROP INDEX messages_role_idx');
await pool.query("INSERT INTO quotas VALUES ('u1', 10), ('u2', 10), ('u3', 10); ANALYZE quotas");
await show(
  '   表太小：quotas 只有 3 行，主键索引也不用',
  'SELECT * FROM quotas WHERE user_id = $1',
  ['u1'],
);
// endregion pitfalls

// region write-cost
console.log('⑤ 索引的代价：每写一行，每个索引都要跟着改');
for (const extra of [0, 3]) {
  await pool.query('DROP TABLE IF EXISTS copy; CREATE TABLE copy (LIKE messages)');
  for (let i = 0; i < extra; i += 1) {
    await pool.query(`CREATE INDEX ON copy (${['session_id', 'created_at', 'role'][i]}, id)`);
  }
  const started = performance.now();
  await pool.query('INSERT INTO copy SELECT * FROM messages LIMIT 200000');
  console.log(
    `   ${extra} 个索引：插入 20 万行用了 ${(performance.now() - started).toFixed(0)} 毫秒`,
  );
}
// endregion write-cost

await db.close();
