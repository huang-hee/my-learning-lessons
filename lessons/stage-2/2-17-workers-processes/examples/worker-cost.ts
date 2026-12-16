// 开一个工作线程要多久、多占多少内存：连续开 8 个空线程，记下每个从创建到能收消息的时间，以及进程常驻内存的增量。
// 在课程目录 lessons/stage-2/2-17-workers-processes 下运行：node examples/worker-cost.ts

import { Worker } from 'node:worker_threads';

// region cost
const rssBefore = process.memoryUsage().rss;
const workers: Worker[] = [];
const startupMs: number[] = [];
for (let i = 0; i < 8; i += 1) {
  const start = performance.now();
  const worker = new Worker(`require('node:worker_threads').parentPort.postMessage('ready')`, {
    eval: true,
  });
  await new Promise((resolve) => worker.once('message', resolve));
  startupMs.push(performance.now() - start);
  workers.push(worker);
}
const grownMb = (process.memoryUsage().rss - rssBefore) / 1024 / 1024;
console.log(`每个线程从创建到能收消息（毫秒）：${startupMs.map((ms) => ms.toFixed(1)).join(' ')}`);
console.log(`8 个空线程让进程的常驻内存多了 ${grownMb.toFixed(1)} MB`);
await Promise.all(workers.map((worker) => worker.terminate()));
// endregion cost
