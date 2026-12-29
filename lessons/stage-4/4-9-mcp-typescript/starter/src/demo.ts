import { runAgent } from './agent.ts';
import { connectToolClient, directoryTransport } from './client.ts';
import { withToolRegistry, type ServerSource } from './index.ts';

const sources: ServerSource[] = (['travel', 'benefits'] as const).map((id) => ({
  id,
  connect: () => connectToolClient(directoryTransport(id)),
}));
const selected = process.argv.includes('--travel-only') ? sources.slice(0, 1) : sources;

const mocked = process.env.LESSON_MOCK_LLM === '1';

/** 模拟模型照问题末尾的标记挑工具，真实模型自己挑，不带标记。 */
function scripted(question: string, name: string, code: string): string {
  if (!mocked) return question;
  return `${question}[[scenario:call-tool]] ${JSON.stringify({ name, arguments: { code } })}`;
}

const questions = [
  scripted('差旅制度 A17 是什么？', 'travel__lookup', 'A17'),
  scripted('福利制度 A17 是什么？', 'benefits__lookup', 'A17'),
  scripted('差旅制度 Z99 是什么？', 'travel__lookup', 'Z99'),
];

try {
  await withToolRegistry(selected, async (registry) => {
    console.log('第 1 幕　配置里的服务带来了哪些工具');
    for (const { function: tool } of registry.definitions()) {
      console.log(`  ${tool.name}：${tool.description}`);
    }
    console.log('第 2 幕　模型用别名调用工具');
    for (const question of questions) {
      console.log(`  问：${question.split('[[')[0]}`);
      for (const message of await runAgent(registry, question)) {
        if (message.role === 'tool') console.log(`    结果：${message.content}`);
        if (message.role !== 'assistant') continue;
        if (!mocked && message.content) console.log(`    回答：${message.content}`);
        for (const { function: call } of message.tool_calls ?? []) {
          console.log(`    模型调用：${call.name} ${call.arguments}`);
        }
      }
    }
  });
  console.log('第 3 幕　连接都已关闭');
} catch (error) {
  console.log(`示例没有跑完：${error instanceof Error ? error.message : String(error)}`);
}
