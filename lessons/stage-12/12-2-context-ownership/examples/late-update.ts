// 晚到的超时怎样把「已完成」改回「失败」。node examples/late-update.ts
import { DatabaseSync } from 'node:sqlite';

interface Update {
  from: string;
  status: string;
  seq: number;
  /** 发送方自己的时钟，毫秒 */
  sentAt: number;
}

// region arrivals
// 任务第 1 次执行超时，第 2 次成功。超时的那条通知在网络里多走了一会儿，后到
const arrivals: Update[] = [
  { from: '第 2 次执行', status: 'completed', seq: 8, sentAt: 10_400 },
  // 两次执行在两台机器上，这台的时钟快了 1 秒
  { from: '第 1 次执行', status: 'failed', seq: 5, sentAt: 10_900 },
];
// endregion arrivals

function replay(name: string, sql: string): void {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, status TEXT, lastSeq INTEGER, updatedAt INTEGER);
    INSERT INTO runs VALUES ('run-42', 'running', 3, 9000);
  `);
  const update = db.prepare(sql);
  console.log(name);
  for (const { from, status, seq, sentAt } of arrivals) {
    const { changes } = update.run({ status, seq, sentAt });
    const row = db.prepare('SELECT status, lastSeq FROM runs').get()!;
    const effect = changes === 1 ? '写入' : '没有命中任何行';
    console.log(`  ${from}报告 ${status}：${effect}，库里是 ${String(row.status)}`);
  }
  db.close();
}

// region overwrite
const overwrite = `
  UPDATE runs SET status = $status, lastSeq = $seq, updatedAt = $sentAt
  WHERE id = 'run-42'
`;
// endregion overwrite

// region by-clock
const byClock = `
  UPDATE runs SET status = $status, lastSeq = $seq, updatedAt = $sentAt
  WHERE id = 'run-42' AND updatedAt <= $sentAt
`;
// endregion by-clock

// region by-seq
const bySeq = `
  UPDATE runs SET status = $status, lastSeq = $seq, updatedAt = $sentAt
  WHERE id = 'run-42' AND lastSeq <= $seq
    AND status NOT IN ('completed', 'failed', 'cancelled')
`;
// endregion by-seq

replay('① 谁后到听谁的', overwrite);
replay('② 比发送时间', byClock);
replay('③ 比归属方编的序号', bySeq);
