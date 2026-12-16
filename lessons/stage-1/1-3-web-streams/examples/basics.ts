// 三种流怎么接起来，以及「锁」：一个流同一时刻只能有一个读者。
// 在课程目录 lessons/stage-1/1-3-web-streams 下运行：node examples/basics.ts

// region pipe
// 可读流：数据从哪来
const source = new ReadableStream<string>({
  start(controller) {
    for (const word of ['web', 'streams', 'demo']) controller.enqueue(word);
    controller.close();
  },
});

// 转换流：一头写进去、一头读出来，中间做处理
const upper = new TransformStream<string, string>({
  transform(chunk, controller) {
    controller.enqueue(chunk.toUpperCase());
  },
});

// 可写流：数据到哪去
const received: string[] = [];
const sink = new WritableStream<string>({
  write(chunk) {
    received.push(chunk);
  },
});

// pipeThrough 返回转换流的可读端，可以接着串；pipeTo 接到终点，返回一个 Promise
await source.pipeThrough(upper).pipeTo(sink);
console.log(`① 写进终点的：${received.join(' ')}`);
// endregion pipe

// region lock
console.log('② 锁');
const stream = new ReadableStream<string>({
  start(controller) {
    controller.enqueue('第一片');
    controller.close();
  },
});
const reader = stream.getReader();
console.log(`   getReader 之后 locked = ${stream.locked}`);
try {
  stream.getReader();
} catch (error) {
  console.log(`   再要一个读者：${(error as Error).name}`);
}
reader.releaseLock();
console.log(`   releaseLock 之后 locked = ${stream.locked}`);
const piped = stream.pipeThrough(new TransformStream());
console.log(
  `   pipeThrough 之后 locked = ${stream.locked}，接手的是返回的新流：locked = ${piped.locked}`,
);
// endregion lock
