// 泄漏的四种常见来源，各模拟 1000 次请求，看回收之后堆多了多少。
// 在课程目录 lessons/stage-2/2-16-memory-cpu-profiling 下运行：node --expose-gc examples/leak-sources.ts

import { EventEmitter } from 'node:events';

const gc = (globalThis as { gc?: () => void }).gc;
if (gc === undefined)
  throw new Error('要加 --expose-gc 运行：node --expose-gc examples/leak-sources.ts');
const heap = () => {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
};
// 每次请求带着约 12 KB 的字符串。用 join 拼：repeat 拼出来的字符串内部是共享的，占不了这么多内存
const payload = (i: number) => Array.from({ length: 200 }, () => `第 ${i} 次请求的数据 `).join('');

async function measure(label: string, request: (i: number) => void): Promise<void> {
  const before = heap();
  for (let i = 0; i < 1000; i += 1) request(i);
  await new Promise((resolve) => setImmediate(resolve));
  const grown = (heap() - before) / 1024 / 1024;
  console.log(`${label.padEnd(16)} 1000 次请求后多了 ${grown.toFixed(1).padStart(5)} MB`);
}

// region sources
// ① 全局缓存没有上限
const cache = new Map<number, string>();
await measure('① 缓存没上限', (i) => cache.set(i, payload(i)));

// ② 监听器没有移除：监听函数抓住的东西也跟着留下
const events = new EventEmitter();
events.setMaxListeners(0); // 只为了不打印警告；真实代码里不要这样关掉它
await measure('② 监听器没移除', (i) => {
  const data = payload(i);
  events.on('change', () => data.length);
});

// ③ 闭包抓住大对象：只想留一个小函数，却把整个大对象也留下了
const handlers: (() => number)[] = [];
await measure('③ 闭包抓住大对象', (i) => {
  const request = { id: i, body: payload(i) };
  handlers.push(() => request.id); // 只用到 id，可是 request 整个都被抓住了
});

// ④ 定时器没清：定时器活着，它的回调和回调抓住的东西都活着
const timers: NodeJS.Timeout[] = [];
await measure('④ 定时器没清', (i) => {
  const data = payload(i);
  const timer = setInterval(() => data.length, 60_000);
  timer.unref();
  timers.push(timer);
});
// endregion sources

for (const timer of timers) clearInterval(timer);
