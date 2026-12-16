// Web Streams 和 Node 流互转：fetch 的响应体交给 Node 的 pipeline，Node 的流交给 Web 的接口。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/web-interop.ts
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip, gunzipSync } from 'node:zlib';

// region from-web
// 一个 Web 的可读流，相当于 fetch 返回的 response.body
const body = new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('{"id":"m1"}\n'));
    controller.enqueue(new TextEncoder().encode('{"id":"m2"}\n'));
    controller.close();
  },
});
const chunks: Buffer[] = [];
const sink = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    chunks.push(chunk);
    callback();
  },
});
// 转成 Node 的可读流，就能和 Node 的流一起放进 pipeline
await pipeline(Readable.fromWeb(body), createGzip(), sink);
console.log(
  '① fromWeb 之后压缩：',
  gunzipSync(Buffer.concat(chunks)).toString().trim().split('\n'),
);
// endregion from-web

// region to-web
// 反过来：Node 的可读流转成 Web 的，用 1.3 讲过的 pipeThrough、TextDecoderStream
const nodeSource = Readable.from(['你', '好'].map((text) => Buffer.from(text)));
const decoded = Readable.toWeb(nodeSource).pipeThrough(new TextDecoderStream());
let text = '';
for await (const piece of decoded) text += piece;
console.log('② toWeb 之后解码：', text);
// endregion to-web

// region from-generator
// 第三种来源：异步生成器，Readable.from 把它包成可读流，下游要了才往下跑
async function* lines() {
  for (let index = 1; index <= 3; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10)); // 假装每行要等一会儿才有
    yield `第 ${index} 行\n`;
  }
}
let joined = '';
for await (const line of Readable.from(lines())) joined += line;
console.log('③ Readable.from(异步生成器)：', joined.trim().split('\n'));
// endregion from-generator
