// 两个服务共用一张表，其中一个改了表结构。node examples/shared-table.ts
import { DatabaseSync } from 'node:sqlite';

// region shared
const db = new DatabaseSync(':memory:');
db.exec(
  "CREATE TABLE runs (id TEXT PRIMARY KEY, status TEXT); INSERT INTO runs VALUES ('run-42', 'done')",
);

/** 工作台后端：页面靠它显示状态 */
function bffReadStatus(): string {
  return String(db.prepare('SELECT status FROM runs WHERE id = ?').get('run-42')?.status);
}

console.log('升级前，工作台读到：', bffReadStatus());

// 任务服务发了个新版本，把列名改得更准确。它自己的测试全部通过
db.exec('ALTER TABLE runs RENAME COLUMN status TO execution_status');

try {
  console.log('升级后，工作台读到：', bffReadStatus());
} catch (error) {
  console.log('升级后，工作台报错：', (error as Error).message);
}
// endregion shared
db.close();
