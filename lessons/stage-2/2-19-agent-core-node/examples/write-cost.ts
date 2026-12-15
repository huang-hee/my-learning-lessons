// 逐片落库要花多少时间：提交时刷不刷盘、每片一个事务还是攒 20 片一个事务，各差多少。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/write-cost.ts
//
// 数据库文件放在本示例旁边的临时目录（结束时删除），和参考实现一样用 WAL。系统临时目录在有的机器上是内存盘，
// 量出来的不是磁盘的成本。node:sqlite 的调用都是同步的，下面量到的时间就是事件循环被占住、不能处理别的请求的时间。
//
// 两个设置：
// - synchronous：FULL 是 node:sqlite 打开数据库时的默认值，参考实现没有改它，WAL 下每次提交都刷盘；
//   NORMAL 在 WAL 下提交时不刷盘，只在检查点刷盘。
// - fullfsync：macOS 默认的 fsync 只把数据交给磁盘，不要求磁盘把自己的缓存写进存储介质；打开后才等数据真正落盘。
//   Linux 上的 fsync 一般就要求落盘，数字通常更接近 fullfsync 打开的那几行。具体数字取决于机器和磁盘。

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const EVENTS = 500;
const dir = mkdtempSync(join(import.meta.dirname, '.write-cost-'));

// region write
/** 和参考实现的 insertEvent 一样：读 last_seq、插入事件、更新 last_seq。 */
function insertEvent(db: DatabaseSync, seq: number): void {
  db.prepare('SELECT last_seq FROM runs WHERE id = ?').get('run_1');
  db.prepare('INSERT INTO events VALUES (?, ?, ?)').run('run_1', seq, '{"delta":"四个字"}');
  db.prepare('UPDATE runs SET last_seq = ? WHERE id = ?').run(seq, 'run_1');
}

/** 写 EVENTS 个事件，每 batch 个一个事务，返回平均每个事件的微秒数。 */
function measure(synchronous: string, fullfsync: string, batch: number): number {
  const db = new DatabaseSync(join(dir, `${synchronous}-${fullfsync}-${batch}.db`));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`PRAGMA synchronous = ${synchronous}; PRAGMA fullfsync = ${fullfsync}`);
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, last_seq INTEGER NOT NULL);
    CREATE TABLE events (run_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL,
                         PRIMARY KEY (run_id, seq));
    INSERT INTO runs VALUES ('run_1', 0);
  `);
  const started = performance.now();
  for (let seq = 1; seq <= EVENTS; seq += batch) {
    db.exec('BEGIN IMMEDIATE');
    for (let offset = 0; offset < batch; offset += 1) insertEvent(db, seq + offset);
    db.exec('COMMIT');
  }
  db.close();
  return ((performance.now() - started) * 1000) / EVENTS;
}
// endregion write

try {
  console.log('平均每个事件的微秒数     每片一个事务  20 片一个事务');
  for (const synchronous of ['FULL', 'NORMAL']) {
    for (const fullfsync of ['OFF', 'ON']) {
      const label = `synchronous=${synchronous.padEnd(6)} fullfsync=${fullfsync.padEnd(3)}`;
      const single = measure(synchronous, fullfsync, 1).toFixed(0).padStart(6);
      const batched = measure(synchronous, fullfsync, 20).toFixed(0).padStart(6);
      console.log(`${label}   ${single}         ${batched}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
