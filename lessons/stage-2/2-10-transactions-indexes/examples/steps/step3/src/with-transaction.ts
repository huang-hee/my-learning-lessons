/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码还没用到 options、RETRYABLE 和 BEGIN，第 4 步会用到 */
import type { Pool, PoolClient } from 'pg';

// region options
export type IsolationLevel = 'read committed' | 'repeatable read' | 'serializable';

export interface TransactionOptions {
  /** 隔离级别，默认 read committed（PostgreSQL 的默认级别） */
  isolation?: IsolationLevel;
  /** 整个事务最多执行几次（包括第一次），默认 3。只有 40001、40P01 会重试 */
  maxAttempts?: number;
}

/** 序列化失败、死锁：数据库主动中止了事务，整个事务重来一遍通常就能成功 */
const RETRYABLE = new Set(['40001', '40P01']);

/** 隔离级别只能从这几个里选，拼进 BEGIN 的是这里写死的文字，不是调用方传的字符串 */
const BEGIN: Record<IsolationLevel, string> = {
  'read committed': 'BEGIN ISOLATION LEVEL READ COMMITTED',
  'repeatable read': 'BEGIN ISOLATION LEVEL REPEATABLE READ',
  serializable: 'BEGIN ISOLATION LEVEL SERIALIZABLE',
};
// endregion options

// region with-transaction
/**
 * 在一个事务里执行 work：成功提交、抛错回滚，连接一定还回池里。
 * 遇到 40001（序列化失败）、40P01（死锁）时整个事务重新执行，最多 maxAttempts 次。
 * db 传外层 work 拿到的 tx 时是嵌套调用。
 */
export async function withTransaction<T>(
  db: Pool | PoolClient,
  work: (tx: PoolClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const client = await (db as Pool).connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // 回滚失败说明连接已经坏了，不能再借给别人
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}
// endregion with-transaction
