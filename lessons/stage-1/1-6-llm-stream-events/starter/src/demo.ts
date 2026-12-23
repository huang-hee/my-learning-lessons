// 示例：pnpm lesson demo 1.6 运行参考答案，加 --mine 运行自己的代码。
// 命令会启动模拟模型并设置 LLM_BASE_URL；每一幕请求一个场景，打印转换出来的模型事件。
import { toModelEvents } from './model-events.ts';
import { readEvents } from './sse.ts';

const baseUrl = process.env['LLM_BASE_URL'];
if (baseUrl === undefined) {
  console.error('请用 pnpm lesson demo 1.6 运行：它会启动模拟模型，并把地址放进 LLM_BASE_URL');
  process.exit(1);
}

// 工具定义：请求里不带它，模型就不会返回工具调用。具体写法在 4.3 讲
const tools = [
  { name: 'calculator', fields: ['expression'] },
  { name: 'save_note', fields: ['title', 'content'] },
].map(({ name, fields }) => ({
  type: 'function',
  function: {
    name,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])),
      required: fields,
    },
  },
}));

// region ask
async function ask(title: string, input: string): Promise<void> {
  console.log(`\n${title}`);
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env['LLM_API_KEY']
        ? { Authorization: `Bearer ${process.env['LLM_API_KEY']}` }
        : {}),
    },
    body: JSON.stringify({
      model: process.env['LLM_MODEL'] ?? 'mock',
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: input }],
      tools,
    }),
  });
  try {
    for await (const event of toModelEvents(readEvents(response.body!))) {
      console.log(`   ${JSON.stringify(event)}`);
    }
  } catch (error) {
    console.log(`   出错：${error instanceof Error ? error.message : String(error)}`);
  }
}
// endregion ask

await ask('第一幕：普通的文字回复', '你好');
await ask('第二幕：工具调用，参数分几片到达（vendor-quirks）', '[[scenario:vendor-quirks]] 算一下');
await ask('第三幕：一次两个工具调用（parallel-tools）', '[[scenario:parallel-tools]] 算完记下来');
await ask('第四幕：参数不是合法 JSON（bad-arguments）', '[[scenario:bad-arguments]] 算一下');
await ask('第五幕：中途断流（stream-cut）', '[[scenario:stream-cut]] 讲一段');
