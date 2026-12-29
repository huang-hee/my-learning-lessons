// 现成的文件：打开 SQLite，建两张表。学习者写的 SQL 都对着这两张表
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
-- #region schema
create table if not exists inbox (
  source      text not null,
  event_id    text not null,
  body        text not null,             -- 验过签名的正文原文
  status      text not null default 'pending'
              check (status in ('pending', 'processing', 'done', 'dead')),
  attempts    integer not null default 0,
  run_at      integer not null,          -- 最早什么时候可以处理，毫秒
  token       text,                      -- 这次领取的编号
  lease_until integer,                   -- 租约到什么时候，毫秒
  error       text,                      -- 最近一次失败的原因
  received_at integer not null,
  finished_at integer,
  primary key (source, event_id)
) strict;

create table if not exists review_tasks (
  id         integer primary key,
  source     text not null,
  event_id   text not null,
  policy_id  text not null,
  version    integer not null,
  affected   text not null,              -- 受影响的答复编号，JSON 数组
  created_at integer not null
) strict;
-- #endregion schema
`;

// #region open-store
export function openStore(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  // WAL：读的时候不挡写；busy_timeout：别的进程正在写时最多等 5 秒
  db.exec('pragma journal_mode = wal; pragma busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

/** 一起提交，抛出异常就一起回滚 */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('begin immediate');
  try {
    const result = work();
    db.exec('commit');
    return result;
  } catch (error) {
    // 磁盘写满时 SQLite 已经自己回滚了，再回滚一次会报错，盖住真正的原因
    if (db.isTransaction) db.exec('rollback');
    throw error;
  }
}
// #endregion open-store
