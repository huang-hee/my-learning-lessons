/** 同步的数据库驱动会卡住整个进程。node examples/blocking.ts */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

// #region slow
const SLOW = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 8000000)
              SELECT sum(i) AS total FROM n`;

/** 每 10 毫秒记一次时间，返回相邻两次之间最长隔了多久 */
async function longestGap(work: () => unknown): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 10);
  await wait(30);
  await work();
  await wait(30);
  clearInterval(timer);
  return Math.round(longest);
}

const onMainThread = () => new DatabaseSync(':memory:').prepare(SLOW).get();
const inWorker = () =>
  new Promise((resolve, reject) => {
    const code = `const { DatabaseSync } = require('node:sqlite');
      new DatabaseSync(':memory:').prepare(${JSON.stringify(SLOW)}).get();`;
    new Worker(code, { eval: true }).once('exit', resolve).once('error', reject);
  });

console.log('查询在主线程：别的请求最长等了', await longestGap(onMainThread), '毫秒');
console.log('查询在工作线程：别的请求最长等了', await longestGap(inWorker), '毫秒');
// #endregion slow

// #region lock
const dir = mkdtempSync(join(tmpdir(), 'mll-6.11-'));
const path = join(dir, 'lock.sqlite');
const writer = new DatabaseSync(path);
writer.exec('CREATE TABLE t (x)');
writer.exec('BEGIN EXCLUSIVE');
for (const timeout of [0, 300]) {
  const reader = new DatabaseSync(path, { readOnly: true, timeout });
  const start = performance.now();
  try {
    reader.prepare('SELECT * FROM t').all();
  } catch (error) {
    const waited = Math.round(performance.now() - start);
    console.log(`timeout: ${timeout}，等了 ${waited} 毫秒：${(error as Error).message}`);
  }
  reader.close();
}
writer.exec('COMMIT');
writer.close();
rmSync(dir, { recursive: true });
// #endregion lock
