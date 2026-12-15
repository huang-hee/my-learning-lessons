// 用 Node 自带的 node:sqlite 查看服务的数据库：runs、messages、events 三张表。服务运行中也能看。
// 在仓库根目录运行：node lessons/stage-2/2-19-agent-core-node/examples/peek-db.ts <数据文件>
// pnpm lesson demo 2.19 --mine 用的数据文件是 workspace/2.19/data/agent-core.db

import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const path = process.argv[2];
if (path === undefined || !existsSync(path)) {
  console.error(
    '用法：node lessons/stage-2/2-19-agent-core-node/examples/peek-db.ts <数据文件>，文件要已经存在',
  );
  process.exit(1);
}

// region peek
// 只读打开：不会改动数据，也不会和服务抢写锁
const db = new DatabaseSync(path, { readOnly: true });

console.log('runs');
console.table(
  db
    .prepare('SELECT id, session_id, status, input, last_seq, steps FROM runs ORDER BY created_at')
    .all(),
);
console.log('messages');
console.table(
  db
    .prepare(
      'SELECT session_id, position, role, content, run_id FROM messages ORDER BY session_id, position',
    )
    .all(),
);
console.log('events');
console.table(db.prepare('SELECT run_id, seq, type FROM events ORDER BY run_id, seq').all());
db.close();
// endregion peek
