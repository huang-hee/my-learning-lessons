// down 写得出来，不等于数据回得来：新版代码写了图片，一路撤销到第 ① 步之前再执行回来，图片没了。
import { fileURLToPath } from 'node:url';
import { migrateDown, migrateUp } from '../solution/src/migrate.ts';
import * as v3 from '../solution/src/versions/v3.ts';
import { startExampleDb } from './support.ts';

const dir = fileURLToPath(new URL('../solution/migrations', import.meta.url));
const db = await startExampleDb({ schema: false });
console.log(`执行：${(await migrateUp(db.pool, dir)).join('、')}`);
await db.pool.query("insert into sessions values ('ses_1', 'user_1', '看图', now(), now())");
await v3.addMessage(db.pool, {
  id: 'msg_1',
  sessionId: 'ses_1',
  role: 'user',
  parts: [
    { type: 'text', text: '这只猫：' },
    { type: 'image', url: 'https://example.com/cat.png' },
  ],
  createdAt: new Date().toISOString(),
});
const show = async (label: string) => {
  const [message] = await v3.listMessages(db.pool, 'ses_1');
  console.log(`${label}：${JSON.stringify(message?.parts)}`);
};
await show('v3 写进去的');
for (let i = 0; i < 3; i += 1) console.log(`撤销：${await migrateDown(db.pool, dir)}`);
const row = await db.pool.query<{ content: string }>(
  "select content from messages where id = 'msg_1'",
);
console.log(`回到第 ① 步之前，content：${JSON.stringify(row.rows[0]!.content)}`);
console.log(`再执行：${(await migrateUp(db.pool, dir)).join('、')}`);
await show('v3 再读出来');
await db.close();
