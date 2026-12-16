// node examples/pg-vs-redis.ts：同一个令牌桶放在 PostgreSQL 里和放在 Redis 里，突发流量对别的请求的影响
import { Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';
import { createRateLimiter } from '../solution/src/rate-limiter.ts';
import { createRedis } from '../solution/src/redis.ts';
import { startExampleRedis } from './support.ts';

const pg = await startPostgres();
const pool = new Pool({ connectionString: pg.url, max: 10 });
const redis = await startExampleRedis();
const client = createRedis(redis.url);
await redis.connect();

// region pg-bucket
await pool.query(
  'CREATE TABLE rate_buckets (user_id text PRIMARY KEY, tokens double precision NOT NULL, ts bigint NOT NULL)',
);
/** 令牌桶写成一条语句：补令牌、判断、扣减都在 UPDATE 里，和 2.10 的原子更新一样不会超发 */
const TAKE_SQL = `
INSERT INTO rate_buckets AS b (user_id, tokens, ts) VALUES ($1, $2 - 1, $3)
ON CONFLICT (user_id) DO UPDATE
  SET tokens = least($2, b.tokens + ($3 - b.ts) / $4) - 1, ts = $3
  WHERE least($2, b.tokens + ($3 - b.ts) / $4) >= 1
RETURNING tokens`;
// endregion pg-bucket

// region burst
/** 一个用户的 1000 个请求同时涌来，同时另一个用户发了一条普通查询：这条查询等了多久 */
async function burst(name: string, take: () => Promise<unknown>) {
  const flood = Array.from({ length: 1000 }, take);
  const started = performance.now();
  await pool.query('SELECT 1');
  const waited = performance.now() - started;
  await Promise.all(flood);
  console.log(`${name}：普通查询等了 ${waited.toFixed(1)} 毫秒`);
}
let now = 1_000_000;
await burst('限流放在 PostgreSQL 里', () => pool.query(TAKE_SQL, ['user_1', 10, (now += 1), 10]));
const limiter = createRateLimiter(client, {
  capacity: 10,
  refillPerSecond: 10,
  whenUnavailable: 'deny',
  now: () => (now += 1),
});
await burst('限流放在 Redis 里     ', () => limiter.take('user_1'));
await pool.query('SELECT pg_stat_force_next_flush()');
const { rows } = await pool.query<{ upd: string }>(
  "SELECT n_tup_upd AS upd FROM pg_stat_user_tables WHERE relname = 'rate_buckets'",
);
console.log(
  `PostgreSQL 那一轮：1000 个请求各发了一条写语句（真正改了这一行的 ${rows[0]!.upd} 次），排队占满了连接池的 10 条连接`,
);
// endregion burst

client.destroy();
await pool.end();
await pg.stop();
await redis.close();
