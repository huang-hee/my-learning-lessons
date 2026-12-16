import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import * as schema from './schema.ts';

// region create-db
/** 在 pg 的连接池外面套一层 Drizzle。传 schema 之后才能用 db.query.<表名> 的关系查询 */
export function createDb(pool: Pool, options: { log?: boolean } = {}) {
  return drizzle(pool, { schema, logger: options.log ?? false });
}

export type Db = ReturnType<typeof createDb>;
// endregion create-db
