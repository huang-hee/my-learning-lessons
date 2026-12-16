// 判题用的子进程：用被测代码的队列领一个任务，打印任务编号，然后一直不完成，等着被杀。
// 参数：被测代码目录、连接地址、假时钟的时间（毫秒）、租约长度（毫秒）
import { join } from 'node:path';
import { Pool } from 'pg';
import type * as QueueModule from '../../solution/src/queue.ts';

const [targetDir, url, nowMs, visibilityMs] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
];
const { createQueue } = (await import(join(targetDir, 'src', 'queue.ts'))) as typeof QueueModule;
const pool = new Pool({ connectionString: url });
pool.on('error', () => {});
const queue = createQueue({
  pool,
  now: () => new Date(Number(nowMs)),
  visibilityMs: Number(visibilityMs),
});
const job = await queue.claim();
console.log(JSON.stringify({ id: job?.id ?? null }));
// 模拟正在处理：进程一直活着，直到被杀
setInterval(() => {}, 1000);
