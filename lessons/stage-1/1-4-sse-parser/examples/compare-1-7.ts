// 后面 1.7 的对话页用的是一个更简单的 readEvents：把本节判题里的输入原样交给它，看它和本节的解析器差在哪里。
// 在课程目录 lessons/stage-1/1-4-sse-parser 下运行：node examples/compare-1-7.ts

import { readEvents as readEvents17 } from '../../1-7-minimal-chat/solution/src/readEvents.ts';
import { readEvents, SseParser, type SseEvent } from '../solution/src/sse.ts';

type Reader = (body: ReadableStream<Uint8Array>) => AsyncGenerator<SseEvent>;

const stream = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

/** 只比较三个字段；id 为空字符串和不带 id 是一回事 */
async function collect(read: Reader, chunks: Uint8Array[]): Promise<string> {
  const events: string[] = [];
  for await (const { event, data, id } of read(stream(chunks))) {
    events.push(JSON.stringify({ event, data, id: id || undefined }));
  }
  return events.join(' ');
}

// region cases
const cases: [string, string][] = [
  ['基本事件', 'event: delta\ndata: 1\n\ndata: 2\n\n'],
  ['多行 data', 'data: YHOO\ndata: +2\ndata: 10\n\ndata\n\ndata\ndata\n\ndata:'],
  ['注释和不认识的字段', ': ping\n\n: 心跳\ndata: a\n: 注释\ndata: b\n\nfoo: bar\nDATA: x\n\n'],
  ['冒号后的空格', 'data:test\n\ndata:  third\n\ndata: a: b\n\ndata :x\n\n'],
  ['id', 'id: 1\ndata: a\n\nid\ndata: b\n\nid: 5\ndata: c\n\nid: 6\0\ndata: d\n\n'],
  ['BOM', '\uFEFFdata: a\n\n'],
  ['半个事件', 'data: a\n\ndata: b\n'],
  ['三种换行', 'data: 中\r\ndata: 文\r\n\r\ndata: 😀\rdata: 完\r\r'],
];
// endregion cases

// region compare
console.log('① 同样的输入，在每一个字节位置切成两片，结果和本节的解析器是否相同：');
for (const [name, text] of cases) {
  const bytes = new TextEncoder().encode(text);
  const expected = await collect(readEvents, [bytes]);
  let differs = 0;
  for (let cut = 0; cut < bytes.length; cut += 1) {
    const chunks = cut === 0 ? [bytes] : [bytes.slice(0, cut), bytes.slice(cut)];
    if ((await collect(readEvents17, chunks)) !== expected) differs += 1;
  }
  console.log(`   ${name}：${differs === 0 ? '相同' : `${differs} 种切法不同`}`);
}
// endregion compare

// region timing
console.log('② 以 \\r 结束的事件什么时候交出来：发出 data: a\\r\\r 之后，过 300 毫秒才有下一片');
for (const [name, read] of [
  ['简化版（1.7 用）', readEvents17],
  ['本节的 readEvents', readEvents],
] as const) {
  const started = Date.now();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode('data: a\r\r'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      controller.enqueue(new TextEncoder().encode(': 心跳\n\n'));
      controller.close();
    },
  });
  for await (const event of read(body)) {
    console.log(`   ${name}：第 ${Date.now() - started} 毫秒交出 ${JSON.stringify(event.data)}`);
  }
}
// endregion timing

// region extras
console.log('③ 空的 id 字段把 last event ID 清空之后，下一条事件的 id：');
for (const [name, read] of [
  ['简化版（1.7 用）', readEvents17],
  ['本节的 readEvents', readEvents],
] as const) {
  const ids: string[] = [];
  const text = 'id: 1\ndata: a\n\nid\ndata: b\n\n';
  for await (const event of read(stream([new TextEncoder().encode(text)]))) {
    ids.push(event.id === undefined ? '不带 id' : JSON.stringify(event.id));
  }
  console.log(`   ${name}：${ids.join('、')}`);
}

console.log('④ 本节的解析器另外提供的：');
const parser = new SseParser();
parser.push('retry: 3000\nid: 7\n\n');
console.log(`   retry=${parser.retry}，lastEventId=${JSON.stringify(parser.lastEventId)}`);
// endregion extras
