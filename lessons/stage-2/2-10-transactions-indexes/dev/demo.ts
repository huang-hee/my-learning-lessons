// pnpm lesson demo 2.10：用你的 consumeQuota、withTransaction、indexes.sql 跑三幕：
// 并发扣额度、死锁后自动重试、两条慢查询的执行计划。每次运行起一个临时的 PostgreSQL，结束时清理。
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool, type PoolClient } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';
import type * as QuotaModule from '../solution/src/quota.ts';
import { RECENT_MESSAGES, SESSIONS_PAGE } from '../solution/src/slow-queries.ts';
import type * as TransactionModule from '../solution/src/with-transaction.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const { consumeQuota } = (await import(join(target, 'src', 'quota.ts'))) as typeof QuotaModule;
const { withTransaction } = (await import(
  join(target, 'src', 'with-transaction.ts')
)) as typeof TransactionModule;
const describe = (error: unknown) => {
  const code = (error as { code?: unknown }).code;
  return `${typeof code === 'string' ? `${code} ` : ''}${error instanceof Error ? error.message : String(error)}`;
};
const within = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise,
    new Promise<'超时'>((resolve) => setTimeout(() => resolve('超时'), ms).unref()),
  ]);

console.log('正在启动临时的 PostgreSQL……');
const service = await startPostgres();
const pool = new Pool({ connectionString: service.url, max: 10 });
pool.on('error', () => {});
await pool.query(await readFile(join(target, 'schema.sql'), 'utf8'));

console.log('① 额度 10，50 个请求同时扣减（先让每个请求都读完、再一起写）');
await pool.query("INSERT INTO quotas VALUES ('user_1', 10)");
const gate = new Client({ connectionString: service.url });
await gate.connect();
await gate.query('BEGIN; LOCK TABLE quotas IN SHARE MODE');
const calls = Array.from({ length: 50 }, () =>
  consumeQuota(pool, 'user_1').then(
    (ok) => (ok ? '成功' : '额度不够'),
    (error: unknown) => `出错 ${describe(error)}`,
  ),
);
const watcher = new Client({ connectionString: service.url });
await watcher.connect();
for (let i = 0; i < 200; i += 1) {
  // 连接池的 10 条连接都卡在锁上了，另开一条连接来看
  const waiting = await watcher.query<{ n: string }>(
    "SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
  );
  if (Number(waiting.rows[0]!.n) >= 10) break;
  await new Promise((resolve) => setTimeout(resolve, 20));
}
await watcher.end();
await gate.query('COMMIT');
await gate.end();
const outcomes = await Promise.all(calls);
const tally = new Map<string, number>();
for (const outcome of outcomes) tally.set(outcome, (tally.get(outcome) ?? 0) + 1);
const left = await pool.query<{ remaining: number }>(
  "SELECT remaining FROM quotas WHERE user_id = 'user_1'",
);
console.log(
  `   ${[...tally].map(([what, n]) => `${what} ${n} 次`).join('，')}；最后剩 ${left.rows[0]!.remaining}`,
);
console.log('   正确的实现：成功 10 次、额度不够 40 次，最后剩 0');

console.log('② 两个事务按相反的顺序改两行，形成死锁');
await pool.query("INSERT INTO quotas VALUES ('a', 0), ('b', 0)");
const attempts = { 甲: 0, 乙: 0 };
let release!: () => void;
const both = new Promise<void>((resolve) => (release = resolve));
let arrived = 0;
const transfer = (name: '甲' | '乙', first: string, second: string) =>
  withTransaction(pool, async (tx: PoolClient) => {
    attempts[name] += 1;
    await tx.query('UPDATE quotas SET remaining = remaining + 1 WHERE user_id = $1', [first]);
    if (attempts[name] === 1) {
      arrived += 1;
      if (arrived === 2) release();
      await both;
    }
    await tx.query('UPDATE quotas SET remaining = remaining + 1 WHERE user_id = $1', [second]);
  }).then(
    () => `${name} 成功（执行了 ${attempts[name]} 次）`,
    (error: unknown) => `${name} 失败：${describe(error)}`,
  );
const result = await within(
  Promise.all([transfer('甲', 'a', 'b'), transfer('乙', 'b', 'a')]),
  15_000,
);
console.log(`   ${result === '超时' ? '15 秒还没结束' : result.join('；')}`);
console.log(
  '   正确的实现：数据库约 1 秒后中止其中一个（40P01），withTransaction 重来一遍，两个都成功',
);

console.log('③ 两条慢查询：20 万条消息，执行 indexes.sql 前后');
await pool.query(`
  INSERT INTO sessions (id, owner_id, title, created_at, updated_at)
  SELECT 'ses_' || g, CASE WHEN g <= 2000 THEN 'user_heavy' ELSE 'user_' || (g % 200) END, '会话 ' || g,
         timestamptz '2026-01-01' + g * interval '1 minute', timestamptz '2026-01-01' + g * interval '1 minute'
  FROM generate_series(1, 8000) AS g;
  INSERT INTO messages (id, session_id, role, content, created_at)
  SELECT 'msg_' || g, CASE WHEN g <= 3000 THEN 'ses_1' ELSE 'ses_' || (g % 8000 + 1) END, 'user', '内容',
         timestamptz '2026-01-01' + g * interval '1 second'
  FROM generate_series(1, 200000) AS g;
  ANALYZE`);
const slow = [
  ['会话 ses_1 最近的 50 条消息（它有 3000 多条）', RECENT_MESSAGES, ['ses_1', 50]],
  [
    'user_heavy 的会话列表下一页（他有 2000 个会话）',
    SESSIONS_PAGE,
    ['user_heavy', '2026-01-01T20:00:00.000Z', 'ses_1200', 20],
  ],
] as const;
async function showPlans(stage: string) {
  for (const [label, sql, values] of slow) {
    const plan = await pool.query<{ 'QUERY PLAN': string }>(`EXPLAIN (ANALYZE, COSTS OFF) ${sql}`, [
      ...values,
    ]);
    const lines = plan.rows.map((row) => row['QUERY PLAN'].trim());
    const nodes = lines.filter(
      (text) => /(Scan|Sort)\b/.test(text) && !/Sort (Key|Method)/.test(text),
    );
    const time = lines.find((text) => text.startsWith('Execution Time')) ?? '';
    console.log(`   ${stage}｜${label}`);
    for (const node of nodes)
      console.log(`     ${node.replace(/^->\s*/, '').replace(/\s*\(actual.*$/, '')}`);
    console.log(`     ${time}`);
  }
}
await showPlans('执行前');
try {
  await pool.query(await readFile(join(target, 'indexes.sql'), 'utf8'));
  await pool.query('ANALYZE');
} catch (error) {
  console.log(`   indexes.sql 执行失败：${describe(error)}`);
}
await showPlans('执行后');

// 起始代码出错时不还连接：pool.end() 会一直等它们，直接结束实例；先给这些连接挂上 error 监听器，免得断开时进程崩掉
const clients = (pool as unknown as { _clients?: { on(event: 'error', fn: () => void): void }[] })
  ._clients;
for (const client of clients ?? []) client.on('error', () => {});
if (pool.totalCount === pool.idleCount) await pool.end();
await service.stop();
