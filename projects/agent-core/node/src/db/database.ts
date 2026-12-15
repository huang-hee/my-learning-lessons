import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from './migrations.ts';

export type Database = DatabaseSync;

// region 打开数据库
export function openDatabase(path: string): Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // WAL：读不阻塞写，事件流查库时执行器仍能继续写事件
  db.exec('PRAGMA journal_mode = WAL');
  // SQLite 默认不检查外键，要每个连接单独打开
  db.exec('PRAGMA foreign_keys = ON');
  // 数据库被锁时最多等 5 秒再报错，而不是立即失败
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}
// endregion 打开数据库

// region 事务
/**
 * 在一个事务里执行 work：全部成功才提交，任何一步抛错都回滚。
 * node:sqlite 没有事务辅助函数，这里手写 BEGIN / COMMIT / ROLLBACK。
 * 用 BEGIN IMMEDIATE 一开始就拿写锁，避免两个事务都读完再抢着写时互相等待。
 */
export function transaction<T>(db: Database, work: () => T): T {
  // 已经在外层事务里时直接执行，不开新事务，由外层统一提交或回滚。
  // 这意味着内层抛出的错误必须一直传到外层：内层自己 catch 掉再继续，
  // 外层会把一半成功、一半失败的写入一起提交。需要「内层失败只撤销内层」时要改用 SAVEPOINT。
  if (db.isTransaction) return work();

  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // 有些错误（如磁盘 IO 错误、INSERT OR ROLLBACK 冲突）发生时 SQLite 已经自己回滚了，
    // 这时再 ROLLBACK 会抛「没有活动的事务」，把真正的原因盖掉，所以先确认事务还在
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
// endregion 事务
