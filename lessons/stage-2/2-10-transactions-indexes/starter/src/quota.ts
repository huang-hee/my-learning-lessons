import type { Pool, PoolClient } from 'pg';

// region consume
/**
 * 给用户扣 1 次额度。扣到了返回 true；额度已经用完、或者没有这个用户的额度记录，返回 false。
 * db 可以是连接池，也可以是 withTransaction 交给 work 的 tx（扣额度和别的写入放在同一个事务里）。
 */
export async function consumeQuota(db: Pool | PoolClient, userId: string): Promise<boolean> {
  // 先查还剩几次，够的话再把减 1 之后的值写回去
  const found = await db.query<{ remaining: number }>(
    'SELECT remaining FROM quotas WHERE user_id = $1',
    [userId],
  );
  const remaining = found.rows[0]?.remaining;
  if (remaining === undefined || remaining <= 0) return false;
  await db.query('UPDATE quotas SET remaining = $2 WHERE user_id = $1', [userId, remaining - 1]);
  return true;
}
// endregion consume
