// 示例：pnpm lesson demo 1.4 运行参考答案，加 --mine 运行自己的代码。分三幕，每一幕看一个现象。
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { readEvents, SseParser, type SseEvent } from './sse.ts';

const show = (event: SseEvent) =>
  `${event.event} ${JSON.stringify(event.data)}${event.id === undefined ? '' : ` id=${event.id}`}`;

// region spec-example
console.log('第一幕：规范里的示例流，逐块喂给解析器');
const blocks = [
  ': test stream\n\n',
  'data: first event\nid: 1\n\n',
  'data:second event\nid\n\n',
  'data:  third event\n\n',
];
const parser = new SseParser();
for (const block of blocks) {
  const events = parser.push(block);
  const result = events.length === 0 ? '（没有事件）' : events.map(show).join('；');
  console.log(
    `   ${JSON.stringify(block).padEnd(30)} → ${result}，lastEventId=${JSON.stringify(parser.lastEventId)}`,
  );
}
// endregion spec-example

console.log('\n第二幕：同一段字节在每一个位置切成两片，结果是否都相同');
const bytes = new TextEncoder().encode('data: 你好\r\ndata: 世界\r\n\r\ndata: 😀\r\r');
const stream = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
const collect = async (chunks: Uint8Array[]) => {
  const events: string[] = [];
  for await (const event of readEvents(stream(chunks))) events.push(show(event));
  return events.join('；');
};
const whole = await collect([bytes]);
console.log(`   一次收到：${whole}`);
let differs = 0;
for (let cut = 1; cut < bytes.length; cut += 1) {
  const result = await collect([bytes.slice(0, cut), bytes.slice(cut)]);
  if (result !== whole) {
    differs += 1;
    if (differs <= 3) console.log(`   在第 ${cut} 个字节切开：${result || '（没有事件）'}`);
  }
}
console.log(
  `   共 ${bytes.length - 1} 种切法，${differs === 0 ? '结果都相同' : `${differs} 种结果不同`}`,
);

console.log('\n第三幕：从本地 SSE 服务边收边解析，读完看 lastEventId 和 retry');
const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  // 故意按奇怪的位置分几次写出，中间停一会儿
  const parts = [
    'retry: 2000\n: 心跳\n\nid: 1\nda',
    'ta: 第一条\n\nid: 2\ndata: 第',
    '二条\n\nid: 3\ndata: 没写完',
  ];
  void (async () => {
    for (const part of parts) {
      response.write(part);
      await sleep(200);
    }
    response.end();
  })();
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address() as AddressInfo;

const started = Date.now();
const response = await fetch(`http://127.0.0.1:${port}/`);
const reconnect = new SseParser();
for await (const event of readEvents(response.body!, reconnect)) {
  console.log(`   第 ${Date.now() - started} 毫秒收到：${show(event)}`);
}
console.log(
  `   流结束：lastEventId=${JSON.stringify(reconnect.lastEventId)}，retry=${reconnect.retry}`,
);
console.log(
  '   期望：lastEventId="2"，retry=2000。最后半个事件没等到空行，连同它的 id 3 一起丢弃；' +
    '重连时带 Last-Event-ID: 2，等 2000 毫秒',
);
server.close();
