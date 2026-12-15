// 一次流式请求有四种结局：完整结束、用户停止、服务端返回错误、中途断流。用本地模拟模型逐个演示怎么区分。
// 在课程目录 lessons/stage-1/1-7-minimal-chat 下运行：node examples/stop-or-error.mjs

import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import { readEvents } from '../solution/src/readEvents.ts';

const mock = await startMockLlm(); // 随机端口，不影响别的服务

// region ask
async function ask(question, { stopAfterMs } = {}) {
  const controller = new AbortController();
  if (stopAfterMs !== undefined) setTimeout(() => controller.abort(), stopAfterMs);
  let text = '';
  try {
    const response = await fetch(`${mock.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mock',
        stream: true,
        messages: [{ role: 'user', content: question }],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel(); // 不读的响应体要取消，连接才能释放
      return `服务端错误：状态码 ${response.status}`;
    }

    for await (const { data } of readEvents(response.body)) {
      if (data === '[DONE]') return `完整结束，收到「${text}」`;
      text += JSON.parse(data).choices[0]?.delta?.content ?? '';
    }
    return `断流：连接正常关闭了，但没有收到 [DONE]，只收到「${text}」`;
  } catch (error) {
    // 先看是不是自己中断的，再看是什么错误
    if (controller.signal.aborted) return `用户停止：${error.name}，已收到「${text}」`;
    return `断流：读取时出错 ${error.name}（${error.message}），只收到「${text}」`;
  }
}
// endregion ask

console.log('① 正常提问 →', await ask('你好'));
console.log('② 0.5 秒后停止 →', await ask('[[scenario:slow]] 你好', { stopAfterMs: 500 }));
console.log('③ 服务端 500 →', await ask('[[scenario:server-error]] 你好'));
console.log('④ 中途断流 →', await ask('[[scenario:stream-cut]] 你好'));

await mock.close();
