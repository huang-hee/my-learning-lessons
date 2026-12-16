// 回复里带换行时，原样写进 data 和用 JSON 写进 data，1.4 的解析器各读出什么。
// 在课程目录下运行：node examples/sse-newline.ts
import { SseParser } from '../tests/sse-parser.ts';

const reply = '第一行\n\n第三行';

// region compare
const raw = `event: delta\ndata: ${reply}\n\n`;
const json = `event: delta\ndata: ${JSON.stringify({ text: reply })}\n\n`;

for (const [name, text] of [
  ['原样写进 data', raw],
  ['用 JSON 写进 data', json],
] as const) {
  console.log(`${name}，发出的原文：${JSON.stringify(text)}`);
  for (const event of new SseParser().push(text)) {
    console.log(`   解析出 ${event.event}：${JSON.stringify(event.data)}`);
  }
}
// endregion compare
