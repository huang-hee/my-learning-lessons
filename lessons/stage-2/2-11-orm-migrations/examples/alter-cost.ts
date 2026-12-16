// 哪些 alter table 只改表的定义、哪些要把整张表重写一遍：看表的数据文件编号（relfilenode）变没变。
import { describeError, startExampleDb } from './support.ts';

const db = await startExampleDb();
const q = (sql: string) => db.pool.query(sql);
await q("insert into sessions values ('ses_1', 'user_1', '你好', now(), now())");
await q(
  "insert into messages select 'msg_' || g, 'ses_1', 'user', repeat('字', 100), now() from generate_series(1, 200000) as g",
);
console.log(`PostgreSQL ${db.version}，messages 有 20 万行`);

// region measure
const fileOf = async () =>
  (await db.pool.query<{ f: number }>("select pg_relation_filenode('messages') as f")).rows[0]!.f;
async function measure(sql: string) {
  const before = await fileOf();
  const start = performance.now();
  await q(sql);
  const ms = (performance.now() - start).toFixed(1).padStart(6);
  console.log(`${ms} 毫秒  ${before === (await fileOf()) ? '没有重写' : '重写了表'}  ${sql}`);
}
// endregion measure

await measure('alter table messages add column parts jsonb');
await measure("alter table messages add column lang text not null default 'zh'");
await measure('alter table messages add column seen_at timestamptz default now()');
await measure('alter table messages add column token uuid default gen_random_uuid()');
await measure('alter table messages alter column content drop not null');
await measure('alter table messages alter column content set not null');
await measure('alter table messages alter column content type jsonb using to_jsonb(content)');
await measure('alter table messages drop column lang');

// 迁移器把每个迁移放进事务；有的语句不能在事务里执行
try {
  await q('begin; create index concurrently messages_role_idx on messages (role); commit;');
} catch (error) {
  console.log(`事务里建索引 concurrently：${describeError(error)}`);
}
await db.close();
