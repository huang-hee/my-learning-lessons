// 最小的 Agent 循环：把 4.4 用 Python 写的循环改写成 TypeScript，工具来自 MCP 目录。课程写好的，不用改。
import { toolText, type ToolRegistry } from './registry.ts';

type ToolCall = { id: string; function: { name: string; arguments: string } };
type Message =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

async function askModel(messages: Message[], registry: ToolRegistry) {
  const baseUrl = process.env.LLM_BASE_URL;
  if (!baseUrl) throw new Error('请用 pnpm lesson demo 4.9 运行，它会启动模拟模型');
  const key = process.env.LLM_API_KEY;
  const tools = registry.definitions();
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL ?? 'mock',
      messages,
      ...(tools.length > 0 ? { tools } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`模型服务返回 HTTP ${response.status}`);
  const body = (await response.json()) as {
    choices: [{ message: Extract<Message, { role: 'assistant' }> }];
  };
  return body.choices[0].message;
}

// #region execute
async function execute(registry: ToolRegistry, call: ToolCall): Promise<string> {
  try {
    const args = JSON.parse(call.function.arguments) as Record<string, unknown>;
    return toolText(await registry.call(call.function.name, args));
  } catch (error) {
    // 连接断了、超时、模型编了一个工具名，都告诉模型，循环继续
    return `工具调用失败：${error instanceof Error ? error.message : String(error)}`;
  }
}
// #endregion execute

// #region loop
export async function runAgent(
  registry: ToolRegistry,
  prompt: string,
  maxSteps = 5,
): Promise<Message[]> {
  const messages: Message[] = [{ role: 'user', content: prompt }];
  for (let step = 0; step < maxSteps; step++) {
    const reply = await askModel(messages, registry);
    messages.push(reply);
    if (!reply.tool_calls?.length) break;
    for (const call of reply.tool_calls) {
      const content = await execute(registry, call);
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
  }
  return messages;
}
// #endregion loop
