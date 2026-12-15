// 模型流式接口返回的是什么：启动本地模拟模型，请求一次，打印第一个事件的原文和每个事件里的关键字段。
// 在课程目录 lessons/stage-1/1-7-minimal-chat 下运行：node examples/stream-format.mjs

import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import { readEvents } from '../solution/src/readEvents.ts';

const mock = await startMockLlm(); // 随机端口，不影响别的服务

// region request
const response = await fetch(`${mock.baseUrl}/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'mock',
    stream: true,
    messages: [{ role: 'user', content: '你好' }],
  }),
});
console.log(`状态码 ${response.status}，Content-Type: ${response.headers.get('content-type')}`);
// endregion request

// region events
let first = true;
for await (const { data } of readEvents(response.body)) {
  if (first) {
    console.log(`第一个事件的原文：data: ${data}`);
    first = false;
  }
  if (data === '[DONE]') {
    console.log('data: [DONE]  ← 结束标记');
    break;
  }
  const choice = JSON.parse(data).choices[0];
  console.log(
    `delta.content=${JSON.stringify(choice.delta.content ?? null)}  finish_reason=${choice.finish_reason}`,
  );
}
// endregion events

await mock.close();
