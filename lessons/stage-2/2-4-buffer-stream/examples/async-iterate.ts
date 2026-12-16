// 用 for await 读流：自带背压，中途退出会销毁流。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/async-iterate.ts
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

// region iterate
let produced = 0;
const source = new Readable({
  highWaterMark: 4, // 对象模式下是 4 个
  objectMode: true,
  read() {
    produced += 1;
    this.push(`第 ${produced} 片`);
  },
});
let consumed = 0;
for await (const piece of source) {
  void piece;
  consumed += 1;
  await sleep(20); // 处理每一片要 20 毫秒
  if (consumed === 10) break;
}
console.log(
  `处理了 ${consumed} 片，源一共被要了 ${produced} 片；break 之后 destroyed = ${source.destroyed}`,
);
// endregion iterate
