// 集成测试：服务接上真的 PostgreSQL，从 HTTP 接口进去，再到数据库里看结果。
// region database
import type { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import {
  SERVICE_HOOK_TIMEOUT_MS,
  startPostgres,
  type PostgresService,
} from '@mll/lesson-kit/services';
import { applySchema, createPool } from '../src/db.ts';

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

// 第 2 步：把下面三个占位改成真正的测试
test.todo('写进去的时间原样读回来，带着表示 UTC 的 Z');
test.todo('额度用完时返回 429，这一条消息不会留在库里');
test.todo('同一个 Idempotency-Key 重发，只写一次，两次拿到同一条消息');
