// 「每个会话带上最后一条消息」的三种写法：逐个查、窗口函数、LATERAL。比较发出的 SQL 条数和结果。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/latest-per-group.ts
import { recordQueries } from '@mll/lesson-kit/services';
import { startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;

// 100 个会话，每个 5 条消息；最后 10 个会话没有消息
await pool.query(`
  INSERT INTO sessions (id, owner_id, title, created_at, updated_at)
  SELECT 'ses_' || lpad(g::text, 3, '0'), 'user_1', '会话 ' || g,
         timestamptz '2026-01-01' + g * interval '1 hour', timestamptz '2026-01-01' + g * interval '1 hour'
  FROM generate_series(1, 100) AS g;
  INSERT INTO messages (id, session_id, role, content, created_at)
  SELECT 'msg_' || lpad(s::text, 3, '0') || '_' || n, 'ses_' || lpad(s::text, 3, '0'), 'user', '第 ' || n || ' 条',
         timestamptz '2026-02-01' + ((s * 7) % 100) * interval '1 hour' + n * interval '1 minute'
  FROM generate_series(1, 90) AS s, generate_series(1, 5) AS n`);

type Row = { id: string; last_message: string | null };

// region n-plus-one
async function nPlusOne(): Promise<Row[]> {
  const sessions = await pool.query<{ id: string }>(
    'SELECT id FROM sessions WHERE owner_id = $1 ORDER BY id',
    ['user_1'],
  );
  const rows: Row[] = [];
  for (const session of sessions.rows) {
    const last = await pool.query<{ id: string }>(
      'SELECT id FROM messages WHERE session_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
      [session.id],
    );
    rows.push({ id: session.id, last_message: last.rows[0]?.id ?? null });
  }
  return rows;
}
// endregion n-plus-one

// region window
const WINDOW = `
  SELECT s.id, m.id AS last_message
  FROM sessions s
  LEFT JOIN (
    SELECT id, session_id,
           row_number() OVER (PARTITION BY session_id ORDER BY created_at DESC, id DESC) AS rn
    FROM messages
  ) m ON m.session_id = s.id AND m.rn = 1
  WHERE s.owner_id = $1
  ORDER BY s.id`;
// endregion window

// region lateral
const LATERAL = `
  SELECT s.id, m.id AS last_message
  FROM sessions s
  LEFT JOIN LATERAL (
    SELECT id FROM messages
    WHERE session_id = s.id
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  ) m ON true
  WHERE s.owner_id = $1
  ORDER BY s.id`;
// endregion lateral

const recorder = recordQueries(pool);
const results: [string, Row[]][] = [];
for (const [name, run] of [
  ['逐个查（N+1）', nPlusOne],
  ['窗口函数', async () => (await pool.query<Row>(WINDOW, ['user_1'])).rows],
  ['LATERAL', async () => (await pool.query<Row>(LATERAL, ['user_1'])).rows],
] as const) {
  recorder.clear();
  const started = performance.now();
  const rows = await run();
  const ms = (performance.now() - started).toFixed(1);
  results.push([name, rows]);
  console.log(`${name}：发出 ${recorder.count()} 条 SQL，用时 ${ms} 毫秒，得到 ${rows.length} 行`);
}
recorder.stop();
const same = results.every(([, rows]) => JSON.stringify(rows) === JSON.stringify(results[0]![1]));
console.log(
  `三种写法的结果${same ? '完全相同' : '不一样'}，节选：${JSON.stringify(results[2]![1].slice(88, 92))}`,
);

await db.close();
