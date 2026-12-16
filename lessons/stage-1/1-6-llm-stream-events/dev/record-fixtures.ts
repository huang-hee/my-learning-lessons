// 判题用的分片取自模拟模型的真实输出。模拟模型的输出变了时，在课程目录下运行一次重新录制：
// node dev/record-fixtures.ts
import { writeFile } from 'node:fs/promises';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';

const recordings = [
  { file: 'text', input: '你好' },
  { file: 'text-usage', input: '你好', includeUsage: true },
  { file: 'multi-tool', input: '[[scenario:multi-tool]] 算两步' },
  { file: 'vendor-quirks', input: '[[scenario:vendor-quirks]] 算一下' },
  { file: 'parallel-tools', input: '[[scenario:parallel-tools]] 算完记下来' },
  { file: 'bad-arguments', input: '[[scenario:bad-arguments]] 算一下' },
  { file: 'stream-cut', input: '[[scenario:stream-cut]] 讲一段' },
];

const mock = await startMockLlm();
try {
  for (const { file, input, includeUsage } of recordings) {
    const response = await fetch(`${mock.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mock',
        stream: true,
        messages: [{ role: 'user', content: input }],
        ...(includeUsage === true ? { stream_options: { include_usage: true } } : {}),
      }),
    });
    // 中途断流的场景读到一半会抛错，保留已经收到的部分
    const decoder = new TextDecoder();
    let text = '';
    try {
      for await (const chunk of response.body!) {
        text += decoder.decode(chunk as Uint8Array, { stream: true });
      }
    } catch {
      // 连接被服务端断开
    }
    await writeFile(new URL(`../tests/fixtures/${file}.sse`, import.meta.url), text);
    console.log(`${file}.sse：${text.length} 个字符`);
  }
} finally {
  await mock.close();
}
