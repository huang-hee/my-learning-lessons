// 取消和完成几乎同时发生时，怎样保证一个任务只有一个终态事件。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/single-terminal.ts
//
// 两方同时想结束同一个任务：执行器要写 completed，取消接口要写 cancelled。
// 用内存里的 SQLite 演示三种写法，最后数一数 events 表里有几个终态事件。

import { DatabaseSync } from 'node:sqlite';

type Finish = (db: DatabaseSync, status: string) => void | Promise<void>;

function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE events (run_id TEXT NOT NULL, type TEXT NOT NULL);
    INSERT INTO runs VALUES ('run_1', 'running');
  `);
  return db;
}

/** 模拟异步数据库驱动：每次查询都要等结果从别处回来，等待期间别的代码可以执行。 */
const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

// region check-then-write
/** 先读状态，没结束再写。读和写之间没有 await：Node 里两方不可能交错执行。 */
const checkThenWrite: Finish = (db, status) => {
  const row = db.prepare('SELECT status FROM runs WHERE id = ?').get('run_1');
  if (row?.status !== 'running') return;
  db.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, 'run_1');
  db.prepare('INSERT INTO events VALUES (?, ?)').run('run_1', `run.${status}`);
};

/** 同样先读再写，但读完要 await 一次（换成异步驱动后就是这样）：两方都读到 running。 */
const checkAwaitWrite: Finish = async (db, status) => {
  const row = db.prepare('SELECT status FROM runs WHERE id = ?').get('run_1');
  await roundTrip();
  if (row?.status !== 'running') return;
  db.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, 'run_1');
  db.prepare('INSERT INTO events VALUES (?, ?)').run('run_1', `run.${status}`);
};
// endregion check-then-write

// region conditional-update
/** 带条件的更新：「没结束才改」由数据库一次完成，改成功（changes 为 1）的一方才写终态事件。 */
const conditionalUpdate: Finish = async (db, status) => {
  await roundTrip();
  const result = db
    .prepare(
      "UPDATE runs SET status = ? WHERE id = ? AND status NOT IN ('completed','failed','cancelled')",
    )
    .run(status, 'run_1');
  if (Number(result.changes) !== 1) return;
  db.prepare('INSERT INTO events VALUES (?, ?)').run('run_1', `run.${status}`);
};
// endregion conditional-update

// region run
const cases: [string, Finish][] = [
  ['① 先读再写，中间没有 await', checkThenWrite],
  ['② 先读再写，中间有 await', checkAwaitWrite],
  ['③ 带条件的更新', conditionalUpdate],
];
for (const [name, finish] of cases) {
  const db = openDb();
  await Promise.all([finish(db, 'completed'), finish(db, 'cancelled')]);
  const types = db
    .prepare('SELECT type FROM events')
    .all()
    .map((row) => String(row.type));
  const status = String(db.prepare('SELECT status FROM runs').get()?.status);
  console.log(`${name}：终态事件 ${types.length} 个（${types.join('、')}），任务状态 ${status}`);
  db.close();
}
// endregion run
