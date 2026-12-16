// 背压：下游写得慢时，上游被拉取了多少次、队列里积了多少。
// 在课程目录 lessons/stage-1/1-3-web-streams 下运行：node examples/backpressure.ts
import { setTimeout as sleep } from 'node:timers/promises';

let started = performance.now();
const log = (text: string) =>
  console.log(`[${((performance.now() - started) / 1000).toFixed(2)}s] ${text}`);

// region slow-sink
/** 下游：每写一片要 100 毫秒 */
function slowSink(label: string) {
  return new WritableStream<string>({
    async write(chunk) {
      await sleep(100);
      log(`${label}写完 ${chunk}`);
    },
  });
}
// endregion slow-sink

// region pull
console.log('① 上游按 pull 生产：下游要了才给');
let pulls = 0;
const lazy = new ReadableStream<string>(
  {
    pull(controller) {
      pulls += 1;
      controller.enqueue(`第 ${pulls} 片`);
      log(`上游第 ${pulls} 次被拉取，enqueue 之后 desiredSize = ${controller.desiredSize}`);
      if (pulls === 6) controller.close();
    },
  },
  { highWaterMark: 2 }, // 队列里最多攒 2 片
);
await lazy.pipeTo(slowSink('　　下游'));
// endregion pull

// region push
console.log('② 上游不看 desiredSize，一开始就把 1000 片全塞进队列');
started = performance.now();
let queue: ReadableStreamDefaultController<string> | undefined;
const eager = new ReadableStream<string>(
  {
    start(controller) {
      queue = controller;
      for (let index = 1; index <= 1000; index += 1) controller.enqueue(`第 ${index} 片`);
      log(`上游塞完了，desiredSize = ${controller.desiredSize}`);
    },
  },
  { highWaterMark: 2 },
);
const stop = new AbortController();
const writing = eager.pipeTo(slowSink('　　下游'), { signal: stop.signal });
await sleep(350);
log(`下游写完 3 片时，队列里还积着 ${2 - (queue?.desiredSize ?? 0)} 片`);
stop.abort(); // 演示到这里：中止 pipeTo，同时取消上游
await writing.catch(() => {});
// endregion push

// region waiting-read
console.log('③ highWaterMark 为 0：队列永远「满」，有读者在等时照样被拉取');
let zeroPulls = 0;
const zero = new ReadableStream<string>(
  {
    pull(controller) {
      zeroPulls += 1;
      console.log(`   第 ${zeroPulls} 次 pull，此时 desiredSize = ${controller.desiredSize}`);
      controller.enqueue(`第 ${zeroPulls} 片`);
    },
  },
  { highWaterMark: 0 },
);
await sleep(20);
console.log(`   还没有人读：被拉取 ${zeroPulls} 次`);
const zeroReader = zero.getReader();
await zeroReader.read();
await zeroReader.read();
console.log(`   读了 2 次：被拉取 ${zeroPulls} 次`);
// endregion waiting-read
