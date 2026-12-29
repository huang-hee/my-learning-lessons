// 现成的文件：值班时看收件表、把死信放回去
import { writeFileSync } from 'node:fs';
import { readConfig } from './config.ts';
import { replay } from './replay.ts';
import { openStore } from './store.ts';

type Row = {
  source: string;
  event_id: string;
  status: string;
  attempts: number;
  error: string | null;
};

const [command, source, eventId, file] = process.argv.slice(2);
const db = openStore(readConfig().inboxPath);

if (command === 'list') {
  const rows = db
    .prepare('select source, event_id, status, attempts, error from inbox order by received_at')
    .all() as Row[];
  if (rows.length === 0) console.log('收件表是空的');
  for (const row of rows) {
    const { source, event_id, status, attempts, error } = row;
    console.log(`${source}  ${event_id}  ${status}  第 ${attempts} 次  ${error ?? ''}`.trimEnd());
  }
} else if (command === 'replay' && source && eventId) {
  const ok = replay(db, source, eventId, Date.now());
  console.log(ok ? '已放回，服务会重新处理' : '没有这一件死信');
  process.exitCode = ok ? 0 : 1;
} else if (command === 'save' && source && eventId && file) {
  const row = db
    .prepare('select body from inbox where source = ? and event_id = ?')
    .get(source, eventId) as { body: string } | undefined;
  if (row) writeFileSync(file, row.body);
  console.log(row ? `正文原文写进了 ${file}` : '没有这个事件');
  process.exitCode = row ? 0 : 1;
} else {
  console.log(
    '用法：npm run inbox -- list\n      npm run inbox -- replay <来源> <事件编号>\n      npm run inbox -- save <来源> <事件编号> <文件>',
  );
  process.exitCode = 1;
}
db.close();
