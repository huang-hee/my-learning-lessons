// Buffer 的内存在哪里：heapUsed、arrayBuffers、external、rss 各看到了什么。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node --expose-gc examples/memory.ts
// region memory
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)}`.padStart(5);

function show(label: string): void {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  console.log(`${label}${mb(rss)}${mb(heapUsed)}${mb(external)}${mb(arrayBuffers)}`);
}

console.log('单位 MB                  rss  heap  ext  arrayBuffers');
show('开始                   ');
const kept = [Buffer.allocUnsafe(200 * 1024 * 1024)];
show('分配 200 MB 的 Buffer  ');
kept[0]!.fill(1);
show('写满它                 ');
kept.length = 0;
// 回收两轮，中间让出一次事件循环：Buffer 的内存在回收之后才真正还回去
globalThis.gc?.();
await new Promise((resolve) => setImmediate(resolve));
globalThis.gc?.();
show('丢掉并回收             ');
// endregion memory

// region relation
const small = Buffer.from('你好');
console.log('Buffer 是 Uint8Array：', small instanceof Uint8Array, '；长度', small.length, '字节');
console.log(
  '小 Buffer 共用一块内存池：底层 ArrayBuffer',
  small.buffer.byteLength,
  '字节，从第',
  small.byteOffset,
  '个字节开始',
);
// endregion relation
