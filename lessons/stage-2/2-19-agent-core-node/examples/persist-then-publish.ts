// 为什么事件要先落库（事务提交）再推送。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/persist-then-publish.ts
//
// 写 message.completed 时要在同一个事务里插入一条 assistant 消息，这次插入失败了（主键冲突），事务回滚。
// 执行器随后把任务写成 failed。客户端和参考实现的事件流一样，按序号丢弃已经收到过的事件。

import { DatabaseSync } from 'node:sqlite';

type Event = { seq: number; type: string };
type Listener = (event: Event) => void;

function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, last_seq INTEGER NOT NULL);
    CREATE TABLE events (run_id TEXT NOT NULL, seq INTEGER NOT NULL, type TEXT NOT NULL,
                         PRIMARY KEY (run_id, seq));
    CREATE TABLE messages (id TEXT PRIMARY KEY, content TEXT NOT NULL);
    INSERT INTO runs VALUES ('run_1', 0);
    INSERT INTO messages VALUES ('msg_1', '上一条消息');
  `);
  return db;
}

// region append
function append(
  db: DatabaseSync,
  publish: Listener,
  type: string,
  alsoWrite: () => void,
  publishBeforeCommit: boolean,
): void {
  db.exec('BEGIN IMMEDIATE');
  let event: Event;
  try {
    const row = db.prepare('SELECT last_seq FROM runs WHERE id = ?').get('run_1');
    event = { seq: Number(row?.last_seq) + 1, type };
    db.prepare('INSERT INTO events VALUES (?, ?, ?)').run('run_1', event.seq, type);
    db.prepare('UPDATE runs SET last_seq = ? WHERE id = ?').run(event.seq, 'run_1');
    if (publishBeforeCommit) publish(event); // 错误：事务还没提交就推送了
    alsoWrite();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (!publishBeforeCommit) publish(event); // 正确：提交成功之后才推送
}
// endregion append

// region run
function run(publishBeforeCommit: boolean): void {
  const db = openDb();
  const received: string[] = [];
  let lastSeen = 0;
  const client: Listener = (event) => {
    if (event.seq <= lastSeen) {
      received.push(`丢弃 ${event.seq} ${event.type}（这个序号收到过）`);
      return;
    }
    lastSeen = event.seq;
    received.push(`${event.seq} ${event.type}`);
  };
  const nothing = () => {};
  const insertDuplicateMessage = () => {
    db.prepare('INSERT INTO messages VALUES (?, ?)').run('msg_1', '这次的回复');
  };

  append(db, client, 'run.started', nothing, publishBeforeCommit);
  append(db, client, 'message.delta', nothing, publishBeforeCommit);
  try {
    append(db, client, 'message.completed', insertDuplicateMessage, publishBeforeCommit);
  } catch (error) {
    console.log(`  写 message.completed 失败，事务回滚：${(error as Error).message}`);
    append(db, client, 'run.failed', nothing, publishBeforeCommit);
  }

  const stored = db
    .prepare('SELECT seq, type FROM events ORDER BY seq')
    .all()
    .map((row) => `${String(row.seq)} ${String(row.type)}`);
  console.log(`  客户端：${received.join('；')}`);
  console.log(`  数据库：${stored.join('；')}`);
  db.close();
}

console.log('① 提交之前推送');
run(true);
console.log('② 提交之后推送');
run(false);
// endregion run
