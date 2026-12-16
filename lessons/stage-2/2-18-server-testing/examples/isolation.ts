// 测试之间怎么隔离：每个测试一个事务、清表、每个测试一个库、每个测试一个用户，各自漏掉什么。
// 在课程目录 lessons/stage-2/2-18-server-testing 下运行：node examples/isolation.ts
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { applySchema, createPool } from '../solution/src/db.ts';
import { loadImplementation, startExampleDb, type Implementation } from './support.ts';

const db = await startExampleDb();
const correct = await loadImplementation();
const buggy = await loadImplementation('no-rollback');

/** 测试的主体：额度只有 1 条，发两条，第二条要 429，库里只剩第一条。返回库里查到的条数 */
async function quotaTest(impl: Implementation, pool: Pool, userId = `user_${randomUUID()}`) {
  const app = impl.buildApp({
    store: impl.createPgStore(pool),
    apiKeys: new Map([['k', userId]]),
    messageQuota: 1,
  });
  const headers = { authorization: 'Bearer k' };
  const created = await app.inject({
    method: 'POST',
    url: '/api/sessions',
    headers,
    payload: { title: '额度' },
  });
  const id = created.json<{ session: { id: string } }>().session.id;
  const send = (content: string) =>
    app.inject({
      method: 'POST',
      url: `/api/sessions/${id}/messages`,
      headers,
      payload: { role: 'user', content },
    });
  const statuses = [(await send('第一条')).statusCode, (await send('第二条')).statusCode];
  const rows = await pool.query('select 1 from messages where session_id = $1', [id]);
  return { id, statuses, stored: rows.rowCount };
}

// region per-test-transaction
console.log('① 每个测试一个事务：测试开始 BEGIN、结束 ROLLBACK，被测代码借到的也是这一条连接');
/** 假的连接池：永远借出测试开了事务的那一条连接 */
const onlyThis = (client: PoolClient) =>
  ({
    connect: () => Promise.resolve({ query: client.query.bind(client), release() {} }),
    query: client.query.bind(client),
  }) as unknown as Pool;

for (const [title, impl] of [
  ['正确的实现', correct],
  ['事务没回滚的实现', buggy],
] as const) {
  const client = await db.pool.connect();
  await client.query('BEGIN');
  const result = await quotaTest(impl, onlyThis(client));
  await client.query('ROLLBACK');
  client.release();
  const left = await db.pool.query('select 1 from messages where session_id = $1', [result.id]);
  console.log(`   ${title}：状态码 ${result.statuses.join('、')}，测试里查到 ${result.stored} 条`);
  console.log(`   测试结束 ROLLBACK 之后，换一条连接还能查到 ${left.rowCount} 条`);
}
// endregion per-test-transaction

// region truncate
console.log('② 清表：每个测试前 TRUNCATE，但漏了 quotas；两个测试都用同一个用户 alice');
const truncate = () => db.pool.query('truncate sessions, messages, idempotency_keys');
const tests = {
  '额度用完返回 429': async () => (await quotaTest(correct, db.pool, 'alice')).statuses[1] === 429,
  发一条消息成功: async () => {
    const app = correct.buildApp({
      store: correct.createPgStore(db.pool),
      apiKeys: new Map([['k', 'alice']]),
    });
    const headers = { authorization: 'Bearer k' };
    const created = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers,
      payload: { title: 't' },
    });
    const url = `/api/sessions/${created.json<{ session: { id: string } }>().session.id}/messages`;
    return (
      (await app.inject({ method: 'POST', url, headers, payload: { role: 'user', content: 'x' } }))
        .statusCode === 201
    );
  },
};
for (const order of [Object.keys(tests), Object.keys(tests).reverse()]) {
  await db.pool.query('truncate quotas');
  const results: string[] = [];
  for (const name of order) {
    await truncate();
    results.push(`${(await tests[name as keyof typeof tests]()) ? '✓' : '✗'} ${name}`);
  }
  console.log(`   ${results.join('  →  ')}`);
}
// endregion truncate

// region database-per-test
console.log('③ 每个测试一个库：完全隔离，代价是每个测试都要建库、建表');
const started = performance.now();
for (let i = 0; i < 10; i += 1) {
  const database = await db.service.createDatabase();
  const pool = createPool(database.url);
  await applySchema(pool);
  await pool.end();
  await database.drop();
}
console.log(
  `   建库、建表、删库 10 次，平均每次 ${Math.round((performance.now() - started) / 10)} 毫秒`,
);
// endregion database-per-test

// region user-per-test
console.log('④ 每个测试一个用户（本节的做法）：不清理，数据挂在各自的用户名下');
const count = async () =>
  (await db.pool.query<{ n: number }>('select count(*)::int as n from sessions')).rows[0]!.n;
const before = await count();
const results = [await quotaTest(correct, db.pool), await quotaTest(correct, db.pool)];
const after = await count();
console.log(`   两个测试各自查到 ${results.map((r) => r.stored).join('、')} 条，互不干扰`);
console.log(`   但库里的会话从 ${before} 个变成 ${after} 个：断言「全表一共几行」的测试没法写`);
// endregion user-per-test

buggy.dispose();
await db.close();
