// 打开 Drizzle 的查询日志，对比起始代码（循环里查）和关系查询各发出了哪些 SQL。
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../solution/src/schema.ts';
import { listSessionsWithMessages as withRelations } from '../solution/src/queries.ts';
import { listSessionsWithMessages as inLoop } from '../starter/src/queries.ts';
import { startExampleDb } from './support.ts';

const example = await startExampleDb();
for (let i = 1; i <= 5; i += 1) {
  await example.pool.query("insert into sessions values ($1, 'user_1', $2, now(), now())", [
    `ses_${i}`,
    `会话 ${i}`,
  ]);
  await example.pool.query("insert into messages values ($1, $2, 'user', '你好', now())", [
    `msg_${i}`,
    `ses_${i}`,
  ]);
}

// region logger
let count = 0;
const db = drizzle(example.pool, {
  schema,
  // 每发出一条 SQL 调用一次 logQuery。写 logger: true 时，Drizzle 用自带的 DefaultLogger 打印到控制台
  logger: {
    logQuery(query, params) {
      count += 1;
      console.log(`   ${count}. ${query.slice(0, 72)}… 参数 ${JSON.stringify(params)}`);
    },
  },
});
// endregion logger

console.log('起始代码：先查会话，再在循环里给每个会话查消息');
await inLoop(db, 'user_1');
console.log('关系查询（with）：');
count = 0;
const rows = await withRelations(db, 'user_1');
console.log(
  `   得到 ${rows.length} 个会话，共 ${rows.reduce((n, s) => n + s.messages.length, 0)} 条消息`,
);
await example.close();
