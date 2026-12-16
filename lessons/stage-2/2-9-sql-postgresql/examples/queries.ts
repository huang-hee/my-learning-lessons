// 连接、分组和 NULL：用一小份会话和消息数据看 SQL 的几种基本查询。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/queries.ts
import { startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;

await pool.query(`
  INSERT INTO sessions (id, owner_id, title, created_at, updated_at) VALUES
    ('ses_a', 'user_1', '旅行计划', '2026-01-01T08:00:00Z', '2026-01-01T08:00:00Z'),
    ('ses_b', 'user_1', '读书笔记', '2026-01-02T08:00:00Z', '2026-01-02T08:00:00Z'),
    ('ses_c', 'user_2', '周报',     '2026-01-03T08:00:00Z', '2026-01-03T08:00:00Z');
  INSERT INTO messages (id, session_id, role, content, created_at) VALUES
    ('msg_1', 'ses_a', 'user',      '去哪里玩？',   '2026-01-01T08:01:00Z'),
    ('msg_2', 'ses_a', 'assistant', '可以去海边。', '2026-01-01T08:02:00Z'),
    ('msg_3', 'ses_c', 'user',      '帮我写周报',   '2026-01-03T08:01:00Z')`);

const show = async (title: string, sql: string, values: unknown[] = []) => {
  const result = await pool.query(sql, values);
  console.log(title);
  if (result.rows.length === 0) console.log('   （没有行）');
  for (const row of result.rows) console.log(`   ${JSON.stringify(row)}`);
};

// region join
await show(
  '① 内连接（JOIN）：只留下两边都对得上的行，没有消息的 ses_b 不见了',
  `SELECT s.id, m.id AS message_id FROM sessions s
   JOIN messages m ON m.session_id = s.id
   WHERE s.owner_id = $1 ORDER BY m.id`,
  ['user_1'],
);
await show(
  '② 左连接（LEFT JOIN）：左边的行全部保留，对不上的那一边是 NULL',
  `SELECT s.id, m.id AS message_id FROM sessions s
   LEFT JOIN messages m ON m.session_id = s.id
   WHERE s.owner_id = $1 ORDER BY s.id, m.id`,
  ['user_1'],
);
// endregion join

// region group
await show(
  '③ 分组（GROUP BY）：每个会话一行。count(m.id) 不数 NULL，count(*) 数行',
  `SELECT s.id, count(m.id) AS messages, count(*) AS rows FROM sessions s
   LEFT JOIN messages m ON m.session_id = s.id
   GROUP BY s.id ORDER BY s.id`,
);
await show(
  '④ HAVING 在分组之后筛选：只要有消息的会话',
  `SELECT s.id, count(m.id) AS messages FROM sessions s
   LEFT JOIN messages m ON m.session_id = s.id
   GROUP BY s.id HAVING count(m.id) > 0 ORDER BY s.id`,
);
// endregion group

// region null
await show(
  '⑤ 和 NULL 比较，结果是 NULL（未知）；判断要用 IS NULL',
  `SELECT NULL = NULL AS "NULL = NULL", NULL <> 'a' AS "NULL <> 'a'",
          NULL IS NULL AS "NULL IS NULL", coalesce(NULL, '默认值') AS "coalesce"`,
);
const noMessages = `SELECT s.id FROM sessions s LEFT JOIN messages m ON m.session_id = s.id WHERE`;
await show(
  '⑥ 找没有消息的会话，写成 m.id = NULL：WHERE 只留下结果为真的行',
  `${noMessages} m.id = NULL`,
);
await show('⑦ 写成 m.id IS NULL', `${noMessages} m.id IS NULL`);
// endregion null

await db.close();
