// 网络分片不按行、也不按字切：同一段 SSE 文本被切成 4 片送达时，逐片处理会出什么错，readEvents 怎么处理。
// 在课程目录 lessons/stage-1/1-7-minimal-chat 下运行：node examples/split-chunks.mjs

import { readEvents } from '../solution/src/readEvents.ts';

// region chunks
const bytes = new TextEncoder().encode('data: {"text":"你好"}\r\n\r\n: 心跳\n\ndata: [DONE]\n\n');
// 切点故意落在「好」字的 3 个字节中间、\r\n 中间、[DONE] 中间
const cuts = [19, 24, 46, bytes.length];
const chunks = cuts.map((end, i) => bytes.slice(i === 0 ? 0 : cuts[i - 1], end));
// endregion chunks

console.log('收到的 4 片（每片单独解码后的样子）：');
for (const chunk of chunks) console.log(`   ${JSON.stringify(new TextDecoder().decode(chunk))}`);

// region naive
console.log('① 每片单独解码，再按空行切：');
for (const chunk of chunks) {
  for (const part of new TextDecoder().decode(chunk).split('\n\n')) {
    if (part.startsWith('data: ')) console.log(`   事件：${JSON.stringify(part.slice(6))}`);
  }
}
// endregion naive

// region read-events
console.log('② 用 readEvents 读同样的 4 片：');
const body = new ReadableStream({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  },
});
for await (const event of readEvents(body)) {
  console.log(`   事件：${JSON.stringify(event.data)}`);
}
// endregion read-events
