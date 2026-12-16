// process.memoryUsage() 各项怎么读：heapUsed 的锯齿、rss 不立刻回落、Buffer 不在堆里。
// 在课程目录 lessons/stage-2/2-16-memory-cpu-profiling 下运行：node --expose-gc examples/memory-usage.ts

import { setTimeout as sleep } from 'node:timers/promises';

const gc = (globalThis as { gc?: () => void }).gc;
if (gc === undefined)
  throw new Error('要加 --expose-gc 运行：node --expose-gc examples/memory-usage.ts');
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const signed = (bytes: number) => `${bytes >= 0 ? '+' : '−'}${mb(Math.abs(bytes))}`;

// region sawtooth
// 没有泄漏、一直在干活：每次「请求」都分配一些临时对象，用完就不要了
console.log('① 没有泄漏时，每 20 毫秒看一次 heapUsed');
const samples: string[] = [];
for (let i = 0; i < 12; i += 1) {
  for (let j = 0; j < 3000; j += 1)
    JSON.parse(JSON.stringify({ id: j, text: `一段消息 ${j}`.padEnd(400, '。') }));
  samples.push(mb(process.memoryUsage().heapUsed));
  await sleep(20);
}
console.log(`   ${samples.join(' → ')}`);
// endregion sawtooth

// region release
console.log('② 分配一大批对象，再全部丢掉');
const show = (label: string) => {
  const { heapUsed, rss } = process.memoryUsage();
  console.log(
    `   ${label.padEnd(12)} heapUsed ${mb(heapUsed).padStart(8)}  rss ${mb(rss).padStart(8)}`,
  );
};
gc();
show('开始');
// 放在一个对象的属性上，好在后面把引用去掉
const holder: { messages: string[] | null } = {
  messages: Array.from({ length: 300_000 }, (_, i) => `消息 ${i} `.repeat(20)),
};
show('分配之后');
holder.messages = null;
show('丢掉引用');
gc();
show('强制回收后');
await sleep(1000);
show('又过了 1 秒');
// endregion release

// region buffer
console.log('③ Buffer 的内容不在 V8 的堆里');
const before = process.memoryUsage();
const buffer = Buffer.alloc(50 * 1024 * 1024, 1);
const after = process.memoryUsage();
console.log(
  `   分配 50 MB 的 Buffer：heapUsed ${signed(after.heapUsed - before.heapUsed)}，arrayBuffers ${signed(after.arrayBuffers - before.arrayBuffers)}，external ${signed(after.external - before.external)}`,
);
void buffer.length;
// endregion buffer
