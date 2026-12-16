// 来自 2.10 的 src/with-transaction.ts，原样带来。
import { setTimeout as sleep } from 'node:timers/promises';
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

// region state
/** 正在事务里的连接：work 拿到的 tx 在这里，嵌套调用靠它认出来 */
const active = new WeakSet<PoolClient>();
let savepoints = 0;

function errorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}
// endregion state

// region with-transaction
/**
 * 在一个事务里执行 work：成功提交、抛错回滚，连接一定还回池里。
 * 遇到 40001（序列化失败）、40P01（死锁）时整个事务重新执行，最多 maxAttempts 次。
 * db 传外层 work 拿到的 tx 时是嵌套调用，见 withSavepoint。
 */
export async function withTransaction<T>(
  db: Pool | PoolClient,
  work: (tx: PoolClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  if (active.has(db as PoolClient)) return withSavepoint(db as PoolClient, work);
  if ('release' in db) {
    throw new TypeError('withTransaction 只接受连接池，或外层 withTransaction 交给 work 的 tx');
  }
  const begin = BEGIN[options.isolation ?? 'read committed'];
  const maxAttempts = options.maxAttempts ?? 3;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runOnce(db, begin, work);
    } catch (error) {
      if (!RETRYABLE.has(String(errorCode(error))) || attempt >= maxAttempts) throw error;
      // 等一小段随机的时间再重来，免得冲突的几方又同时撞在一起
      await sleep(Math.random() * 10 * 2 ** attempt);
    }
  }
}
// endregion with-transaction

// region run-once
async function runOnce<T>(
  pool: Pool,
  begin: string,
  work: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query(begin);
    active.add(client);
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
    active.delete(client);
    client.release(broken);
  }
}
// endregion run-once

// region savepoint
/**
 * 嵌套调用：不开新事务，在外层事务里设一个保存点。
 * work 成功就释放保存点，写入随外层一起提交；work 抛错就回滚到保存点，只撤销内层的写入，
 * 错误照样抛给外层，外层可以接住后继续。嵌套调用不重试，重试由最外层整体进行。
 */
async function withSavepoint<T>(tx: PoolClient, work: (tx: PoolClient) => Promise<T>): Promise<T> {
  savepoints += 1;
  const name = `sp_${savepoints}`;
  await tx.query(`SAVEPOINT ${name}`);
  try {
    const result = await work(tx);
    await tx.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (error) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw error;
  }
}
// endregion savepoint
