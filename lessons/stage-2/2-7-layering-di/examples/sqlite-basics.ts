// node:sqlite 的同步接口、外键、重开文件后数据还在，以及同步接口会卡住事件循环。
// 运行：node examples/sqlite-basics.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'sqlite-basics-'));
const file = join(dir, 'demo.db');

// region sync-api
console.log('① 接口都是同步的：没有 await，调用返回时 SQL 已经执行完');
const db = new DatabaseSync(file);
db.exec(`create table sessions (id text primary key, title text not null);
         create table messages (id text primary key,
                                session_id text not null references sessions (id))`);
const insert = db.prepare('insert into sessions (id, title) values (?, ?)');
console.log('   run 返回：', insert.run('ses_1', '第一个会话'));
console.log('   get 返回：', db.prepare('select * from sessions where id = ?').get('ses_1'));
console.log('   查不到时：', db.prepare('select * from sessions where id = ?').get('ses_x'));
// endregion sync-api

// region foreign-key
console.log('② node:sqlite 默认打开外键检查');
try {
  db.prepare('insert into messages (id, session_id) values (?, ?)').run('msg_1', 'ses_x');
} catch (error) {
  console.log(`   给不存在的会话加消息：${(error as Error).message}`);
}
// endregion foreign-key

// region reopen
console.log('③ 关掉再打开同一个文件，数据还在');
db.close();
const reopened = new DatabaseSync(file);
console.log('   ', reopened.prepare('select count(*) as n from sessions').get());
// endregion reopen

// region blocking
console.log('④ 同步接口执行期间，事件循环停着：定时器到点了也触发不了');
let ticks = 0;
const timer = setInterval(() => (ticks += 1), 10);
reopened.exec('create table numbers (n integer)');
const started = performance.now();
const many = reopened.prepare('insert into numbers values (?)');
reopened.exec('begin');
for (let i = 0; i < 300_000; i += 1) many.run(i);
reopened.exec('commit');
const elapsed = performance.now() - started;
console.log(
  `   写入 30 万行用了 ${elapsed.toFixed(0)} 毫秒，这期间 10 毫秒一次的定时器触发了 ${ticks} 次`,
);
clearInterval(timer);
// endregion blocking

reopened.close();
rmSync(dir, { recursive: true, force: true });
