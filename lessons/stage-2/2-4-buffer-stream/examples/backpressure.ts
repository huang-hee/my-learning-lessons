// 背压：write() 返回 false、drain，以及 highWaterMark 的默认值和单位。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/backpressure.ts
import { once } from 'node:events';
import { getDefaultHighWaterMark, Readable, Writable } from 'node:stream';

console.log('① 默认的 highWaterMark');
console.log(
  `   字节流 ${getDefaultHighWaterMark(false)} 字节，对象模式 ${getDefaultHighWaterMark(true)} 个`,
);

// region slow-writable
/** 每写一片要 10 毫秒的目标，highWaterMark 设成 4 字节，方便看 */
function slowTarget(): Writable {
  return new Writable({
    highWaterMark: 4,
    write(chunk: Buffer, _encoding, callback) {
      setTimeout(callback, 10);
    },
  });
}
// endregion slow-writable

console.log('② write() 的返回值：缓冲区达到 highWaterMark 后返回 false，数据照样收下');
// region write-false
const target = slowTarget();
for (const piece of ['ab', 'cd', 'ef', 'gh']) {
  const ok = target.write(piece);
  console.log(`   write('${piece}') → ${ok}，缓冲区里有 ${target.writableLength} 字节`);
}
await once(target, 'drain');
console.log(`   drain：缓冲区清空了，现在有 ${target.writableLength} 字节`);
// endregion write-false

console.log('③ 守规矩的写法：返回 false 就等 drain');
// region wait-drain
const polite = slowTarget();
let peak = 0;
for (let index = 0; index < 100; index += 1) {
  if (!polite.write('xy')) await once(polite, 'drain');
  peak = Math.max(peak, polite.writableLength);
}
console.log(`   写了 200 字节，缓冲区最多积了 ${peak} 字节`);
const rude = slowTarget();
for (let index = 0; index < 100; index += 1) rude.write('xy');
console.log(`   不等 drain：写完时缓冲区积了 ${rude.writableLength} 字节`);
// endregion wait-drain
await once(rude, 'drain');

console.log('④ 对象模式：highWaterMark 数的是个数，不是字节');
// region object-mode
const objects = new Readable({ objectMode: true, highWaterMark: 2, read() {} });
for (const size of [1, 1024 * 1024, 5]) {
  const ok = objects.push({ payload: 'x'.repeat(size) });
  console.log(`   push 一个 ${size} 字符的对象 → ${ok}，队列里有 ${objects.readableLength} 个`);
}
// endregion object-mode
