// 线程之间传数据：默认复制（结构化克隆），转移只交出所有权，SharedArrayBuffer 两边看到同一块内存。
// 在课程目录 lessons/stage-2/2-17-workers-processes 下运行：node examples/clone-vs-transfer.ts

import { Worker } from 'node:worker_threads';

// 工作线程收到什么就回一条消息说收到了多少字节；收到共享内存时往里面写一个数
const worker = new Worker(
  `const { parentPort } = require('node:worker_threads');
   parentPort.on('message', (data) => {
     if (data instanceof SharedArrayBuffer) new Int32Array(data)[0] = 42;
     parentPort.postMessage(data.byteLength);
   });`,
  { eval: true },
);
const roundTrip = (data: unknown, transfer: ArrayBuffer[] = []) =>
  new Promise<number>((resolve) => {
    worker.once('message', resolve);
    worker.postMessage(data, transfer);
  });

// region measure
const SIZE = 200 * 1024 * 1024; // 200 MB
for (const mode of ['复制', '转移'] as const) {
  const buffer = new ArrayBuffer(SIZE);
  const start = performance.now();
  const received = await roundTrip(buffer, mode === '转移' ? [buffer] : []);
  const ms = (performance.now() - start).toFixed(1);
  console.log(
    `${mode}：工作线程收到 ${received / 1024 / 1024} MB，用了 ${ms} 毫秒；主线程这边的 byteLength 变成 ${buffer.byteLength}`,
  );
}

const shared = new SharedArrayBuffer(4);
await roundTrip(shared);
console.log(`共享：工作线程写入后，主线程读到 ${new Int32Array(shared)[0]}`);
// endregion measure

await worker.terminate();
