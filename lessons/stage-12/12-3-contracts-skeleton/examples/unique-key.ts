// 两个请求同时到达时，唯一键怎样起作用。node examples/unique-key.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTable } from '../solution/src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'mll-12-3-'));
const path = join(dir, 'bff.sqlite');

// region race
// 两个请求各用一条连接，打开同一个库文件
const first = new DatabaseSync(path);
const second = new DatabaseSync(path);
first.exec(createTable);

const find = "SELECT run_id FROM idempotency WHERE subject_id = 'alice' AND key = 'order-1'";
const insert = `INSERT INTO idempotency (tenant_id, subject_id, operation, key, request_hash, run_id)
                VALUES ('acme', 'alice', 'runs.create', 'order-1', 'hash-a', ?)`;

console.log('请求 1 查记录：', first.prepare(find).get());
console.log('请求 2 查记录：', second.prepare(find).get());

console.log('请求 1 写入 run-1：', first.prepare(insert).run('run-1').changes, '行');
try {
  second.prepare(insert).run('run-2');
} catch (error) {
  console.log('请求 2 写入 run-2：', (error as Error).message);
}
// endregion race

// region on-conflict
const safe = second.prepare(`${insert} ON CONFLICT DO NOTHING`);
console.log('请求 2 改用 ON CONFLICT DO NOTHING：', safe.run('run-2').changes, '行');
console.log('那就去读已有的：', second.prepare(find).get()?.run_id);
// endregion on-conflict

first.close();
second.close();
rmSync(dir, { recursive: true });
