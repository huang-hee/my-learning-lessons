/** 旧进程卡住，新进程接手；旧进程醒来，抢在新进程前面写下一条事件 */
import { DatabaseSync } from 'node:sqlite';

function open(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, lease_version INTEGER, lease_until INTEGER,
      last_seq INTEGER);
    CREATE TABLE events (run_id TEXT, seq INTEGER, body TEXT, UNIQUE (run_id, seq));
    INSERT INTO runs VALUES ('run_81f2', 1, 30, 9);
  `);
  return db;
}

/** 只靠「运行 + 序号」唯一：谁先写，算谁的 */
function appendUnchecked(db: DatabaseSync, body: string): string {
  try {
    db.prepare(`INSERT INTO events VALUES ('run_81f2', 10, ?)`).run(body);
    return '写进去了';
  } catch {
    return '被拒绝：第 10 条已经有了';
  }
}

// #region fence
/** 租约到期才能接手。接手时把持有版本加 1，返回新版本；没到期返回 undefined */
function takeOver(db: DatabaseSync, now: number): number | undefined {
  const row = db
    .prepare(
      `UPDATE runs SET lease_version = lease_version + 1, lease_until = :now + 30
       WHERE id = 'run_81f2' AND lease_until <= :now RETURNING lease_version`,
    )
    .get({ now }) as { lease_version: number } | undefined;
  return row?.lease_version;
}

/** 核对版本和写事件在同一个事务里 */
function append(db: DatabaseSync, myVersion: number, body: string): string {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        `UPDATE runs SET last_seq = last_seq + 1 WHERE id = 'run_81f2' AND lease_version = ?
         RETURNING last_seq`,
      )
      .get(myVersion) as { last_seq: number } | undefined;
    if (row !== undefined) {
      db.prepare(`INSERT INTO events VALUES ('run_81f2', ?, ?)`).run(row.last_seq, body);
    }
    db.exec('COMMIT');
    if (row === undefined) return `被拒绝：我是第 ${myVersion} 版，已经有人接手`;
    return `写成第 ${row.last_seq} 条`;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
// #endregion fence

const before = open();
console.log('只有唯一约束');
console.log(`  旧进程先写：${appendUnchecked(before, '旧进程')}`);
console.log(`  新进程再写：${appendUnchecked(before, '新进程')}`);

const after = open();
const oldVersion = 1;
console.log('写之前核对持有版本，租约到第 30 秒');
console.log(`  第 20 秒，新进程来接手：${takeOver(after, 20) ?? '租约还没到期，不能接手'}`);
const newVersion = takeOver(after, 40)!;
console.log(`  第 40 秒，新进程来接手：拿到第 ${newVersion} 版`);
console.log(`  旧进程先写：${append(after, oldVersion, '旧进程')}`);
console.log(`  新进程再写：${append(after, newVersion, '新进程')}`);
