// 集成测试：服务接上真的 PostgreSQL，从 HTTP 接口进去，再到数据库里看结果。
// region database
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import {
  SERVICE_HOOK_TIMEOUT_MS,
  startPostgres,
  type PostgresService,
} from '@mll/lesson-kit/services';
import { buildApp, type AppOptions } from '../src/app.ts';
import { applySchema, createPool } from '../src/db.ts';
import { createPgStore } from '../src/pg-store.ts';

// 整个文件共用一个临时的库：起库要零点几秒到几秒，放在 beforeAll，限时给足
let postgres: PostgresService;
let pool: Pool;
beforeAll(async () => {
  postgres = await startPostgres();
  pool = createPool(postgres.url);
  await applySchema(pool);
}, SERVICE_HOOK_TIMEOUT_MS);

// 先关自己的连接池，再停库
afterAll(async () => {
  await pool?.end();
  await postgres?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);
// endregion database

// region setup
/**
 * 每个测试一个新用户：数据都挂在用户名下，测试之间看不到彼此的数据，不用清表，换顺序也不受影响。
 * 返回接上这个库的服务，和带着这个用户密钥发请求的几个小函数。
 */
function setup(options: Omit<AppOptions, 'store' | 'apiKeys'> = {}) {
  const userId = `user_${randomUUID()}`;
  const key = `key_${randomUUID()}`;
  const app = buildApp({
    store: createPgStore(pool),
    apiKeys: new Map([[key, userId]]),
    ...options,
  });
  onTestFinished(() => app.close());
  const headers = { authorization: `Bearer ${key}` };
  const get = (url: string) => app.inject({ method: 'GET', url, headers });
  const post = (url: string, payload: object, extra: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url, headers: { ...headers, ...extra }, payload });
  /** 新建一个会话，返回它的编号 */
  const newSession = async (title = '测试') =>
    (await post('/api/sessions', { title })).json<{ session: { id: string } }>().session.id;
  return { get, post, newSession };
}
// endregion setup

// region timestamps
test('写进去的时间原样读回来，带着表示 UTC 的 Z', async () => {
  const createdAt = '2030-01-02T03:04:05.678Z';
  const { get, newSession } = setup({ now: () => new Date(createdAt) });
  const id = await newSession();

  // 新建时返回的是内存里那份对象，读回来的才经过了数据库
  const read = await get(`/api/sessions/${id}`);
  expect(read.json()).toMatchObject({ session: { created_at: createdAt, updated_at: createdAt } });
});
// endregion timestamps

// region rollback
test('额度用完时返回 429，这一条消息不会留在库里', async () => {
  const { post, newSession } = setup({ messageQuota: 1 });
  const id = await newSession();
  const send = (content: string) => post(`/api/sessions/${id}/messages`, { role: 'user', content });

  expect((await send('第一条')).statusCode).toBe(201);
  expect((await send('第二条')).statusCode).toBe(429);

  // 直接查库：接口说失败了，库里就不能有这一条
  const rows = await pool.query('select content from messages where session_id = $1', [id]);
  expect(rows.rows).toEqual([{ content: '第一条' }]);
});
// endregion rollback

// region idempotency
test('同一个 Idempotency-Key 重发，只写一次，两次拿到同一条消息', async () => {
  const { post, newSession } = setup();
  const id = await newSession();
  const send = () =>
    post(
      `/api/sessions/${id}/messages`,
      { role: 'user', content: '只要一条' },
      { 'idempotency-key': 'retry-1' },
    );

  const first = await send();
  const second = await send();
  expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
  expect(second.json()).toEqual(first.json());

  const rows = await pool.query('select id from messages where session_id = $1', [id]);
  expect(rows.rows).toHaveLength(1);
});
// endregion idempotency
