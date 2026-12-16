// 翻页：OFFSET 按「跳过几行」翻，游标按「上一页最后一条的位置」翻。翻页中途来了新会话，结果有什么不同。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/pagination.ts
import { startExampleDb } from './support.ts';

const db = await startExampleDb();
const { pool } = db;
const addSession = (n: number) =>
  pool.query("INSERT INTO sessions VALUES ($1, 'user_1', $2, $3, $3)", [
    `ses_${String(n).padStart(2, '0')}`,
    `会话 ${n}`,
    new Date(Date.UTC(2026, 0, 1, n)).toISOString(),
  ]);
for (let n = 1; n <= 6; n += 1) await addSession(n);
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).join(' ');

// region offset
const byOffset = (offset: number) =>
  pool.query<{ id: string }>(
    `SELECT id FROM sessions WHERE owner_id = 'user_1'
     ORDER BY updated_at DESC, id DESC LIMIT 3 OFFSET $1`,
    [offset],
  );
// endregion offset

// region keyset
const afterCursor = (updatedAt: Date, id: string) =>
  pool.query<{ id: string }>(
    `SELECT id FROM sessions WHERE owner_id = 'user_1' AND (updated_at, id) < ($1, $2)
     ORDER BY updated_at DESC, id DESC LIMIT 3`,
    [updatedAt, id],
  );
// endregion keyset

const first = await pool.query<{ id: string; updated_at: Date }>(
  `SELECT id, updated_at FROM sessions WHERE owner_id = 'user_1'
   ORDER BY updated_at DESC, id DESC LIMIT 3`,
);
console.log(`第 1 页：${ids(first.rows)}`);
await addSession(7);
console.log('（这时用户新建了会话 ses_07，它排在最前面）');
console.log(`第 2 页，OFFSET 3：${ids((await byOffset(3)).rows)}`);
const last = first.rows.at(-1)!;
console.log(
  `第 2 页，游标（${last.id} 之后）：${ids((await afterCursor(last.updated_at, last.id)).rows)}`,
);

await db.close();
