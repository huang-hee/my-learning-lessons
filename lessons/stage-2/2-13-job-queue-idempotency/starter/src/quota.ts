// 来自 2.10 的 src/quota.ts，原样带来。
import type { Pool, PoolClient } from 'pg';

// region consume
/**
 * 给用户扣 1 次额度。扣到了返回 true；额度已经用完、或者没有这个用户的额度记录，返回 false。
 * db 可以是连接池，也可以是 withTransaction 交给 work 的 tx（扣额度和别的写入放在同一个事务里）。
 */
export async function consumeQuota(db: Pool | PoolClient, userId: string): Promise<boolean> {
  // 「还有没有」和「扣掉」在一条语句里完成：行被别人改过时，数据库会拿最新的值重新判断条件
  const result = await db.query(
    'UPDATE quotas SET remaining = remaining - 1 WHERE user_id = $1 AND remaining > 0',
    [userId],
  );
  return result.rowCount === 1;
}
// endregion consume
