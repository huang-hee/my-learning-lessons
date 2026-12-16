// SQLite 和 PostgreSQL 的写事务：两个连接同时开写事务、各改各的行，会怎样。
// 在课程目录 lessons/stage-2/2-10-transactions-indexes 下运行：node examples/sqlite-writers.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connect, startExampleDb } from './support.ts';

// region sqlite
console.log('① SQLite（2.19 用的 node:sqlite）：两个连接打开同一个数据库文件');
const dir = mkdtempSync(join(tmpdir(), 'sqlite-writers-'));
const file = join(dir, 'demo.db');
const a = new DatabaseSync(file);
const b = new DatabaseSync(file);
a.exec(
  "CREATE TABLE quotas (user_id TEXT PRIMARY KEY, remaining INTEGER); INSERT INTO quotas VALUES ('u1', 10), ('u2', 10)",
);
a.exec('BEGIN IMMEDIATE');
a.exec("UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1'");
console.log('   A  BEGIN IMMEDIATE，改 u1  →  成功');
try {
  b.exec('BEGIN IMMEDIATE');
  console.log('   B  BEGIN IMMEDIATE  →  成功');
} catch (error) {
  console.log(`   B  BEGIN IMMEDIATE  →  报错 ${(error as Error).message}`);
}
a.exec('COMMIT');
a.close();
b.close();
rmSync(dir, { recursive: true });
// endregion sqlite

// region postgres
console.log('② PostgreSQL：两个连接各开一个事务，改不同的行');
const db = await startExampleDb();
await db.pool.query("INSERT INTO quotas VALUES ('u1', 10), ('u2', 10)");
const A = await connect(db.url, 'A');
const B = await connect(db.url, 'B');
await A.run('BEGIN');
await B.run('BEGIN');
await A.run("UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u1'");
await B.run("UPDATE quotas SET remaining = remaining - 1 WHERE user_id = 'u2'");
await A.run('COMMIT');
await B.run('COMMIT');
// endregion postgres

await A.end();
await B.end();
await db.close();
