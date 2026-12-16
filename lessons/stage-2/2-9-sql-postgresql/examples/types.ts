// PostgreSQL 的类型进了 JavaScript 变成什么。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/types.ts
import { startExampleDb } from './support.ts';

const db = await startExampleDb({ schema: false });
const { pool } = db;

// region types
console.log('① 查询结果里每一列在 JavaScript 里的类型');
const result = await pool.query(`
  SELECT 42::integer                          AS integer_col,
         9007199254740993::bigint             AS bigint_col,
         count(*)                             AS count_col,
         19.90::numeric                       AS numeric_col,
         '2026-01-02T03:04:05.678Z'::timestamptz AS timestamptz_col,
         '{"tags": ["a"], "n": 1}'::jsonb     AS jsonb_col,
         gen_random_uuid()                    AS uuid_col
  FROM (VALUES (1), (2), (3)) AS t(x)`);
for (const [column, value] of Object.entries(result.rows[0] as Record<string, unknown>)) {
  const shown = value instanceof Date ? value.toISOString() : JSON.stringify(value);
  const kind = value instanceof Date ? 'Date' : typeof value;
  console.log(`   ${column.padEnd(16)} ${kind.padEnd(7)} ${shown}`);
}
// endregion types

// region precision
console.log('② bigint 为什么不转成 number');
const big = 9007199254740993n;
console.log(`   数据库里的值：${big}`);
console.log(`   转成 number： ${Number(big)}（超过 2^53 之后，相邻的整数 number 表示不了）`);
// endregion precision

// region timestamp
console.log('③ 同一个 UTC 时间分别存进 timestamptz 和 timestamp，再读回来');
await pool.query('CREATE TABLE times (with_tz timestamptz, without_tz timestamp)');
await pool.query('INSERT INTO times VALUES ($1, $2)', [
  '2026-01-02T03:04:05.678Z',
  '2026-01-02T03:04:05.678Z',
]);
const read = await pool.query<{ with_tz: Date; without_tz: Date }>(
  'SELECT with_tz, without_tz FROM times',
);
const row = read.rows[0]!;
console.log(`   Node 进程的时区：${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
console.log(`   timestamptz 读回：${row.with_tz.toISOString()}`);
console.log(`   timestamp   读回：${row.without_tz.toISOString()}`);
for (const zone of ['UTC', 'Asia/Shanghai']) {
  const client = await pool.connect();
  await client.query(`SET TIME ZONE '${zone}'`);
  const shown = await client.query<{ text: string }>('SELECT with_tz::text AS text FROM times');
  console.log(
    `   连接的时区设成 ${zone.padEnd(13)}，数据库把 timestamptz 显示成 ${shown.rows[0]!.text}`,
  );
  client.release(true); // 改过会话设置的连接不放回池里
}
// endregion timestamp

await db.close();
