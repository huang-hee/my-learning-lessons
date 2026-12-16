// 刷新以后靠什么恢复：对着真实的 Agent 服务（2.19 的参考实现）和模拟模型，比较会话消息和最后一个任务的事件。
// 在课程目录 lessons/stage-1/1-14-streaming-chat-client 下运行：node examples/restore.ts
import { startAgentBackend } from '@mll/lesson-kit/vite-agent';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import type { AgentEvent, Run } from '../solution/src/events.ts';
import { readEvents } from '../solution/src/readEvents.ts';
import type { Message } from '../solution/src/sessionApi.ts';

const mock = await startMockLlm(); // 随机端口，不影响别的服务
const backend = await startAgentBackend({ llmBaseUrl: mock.baseUrl });
const headers = { Authorization: `Bearer ${backend.apiKey}`, 'Content-Type': 'application/json' };

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${backend.url}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}

/** 从头读一个任务的事件；读到 stop 这种事件就断开，读到终态时服务端会自己关掉连接 */
async function readAll(runId: string, stop?: AgentEvent['type']): Promise<AgentEvent[]> {
  const controller = new AbortController();
  const response = await fetch(`${backend.url}/v1/runs/${runId}/events`, {
    headers,
    signal: controller.signal,
  });
  const events: AgentEvent[] = [];
  for await (const { data } of readEvents(response.body!)) {
    events.push(JSON.parse(data) as AgentEvent);
    if (events.at(-1)!.type === stop) {
      controller.abort();
      break;
    }
  }
  return events;
}

// region scenario
// 第一轮：普通回复，完成。第二轮：调用需要确认的 save_note，停在等待确认
const first = (await post<{ run: Run }>('/v1/runs', { input: '你好' })).run;
await readAll(first.id);
const second = (
  await post<{ run: Run }>('/v1/runs', {
    input: '[[scenario:tool-approval]] 帮我记一下购物清单',
    session_id: first.session_id,
  })
).run;
const waiting = (await readAll(second.id, 'tool.approval_required')).at(-1)!;
if (waiting.type !== 'tool.approval_required') throw new Error('第二轮没有停在等待确认');
// 「刷新页面」之前批准它，让第二轮也写出回复
await post(`/v1/runs/${second.id}/approvals/${waiting.data.call_id}`, { decision: 'approve' });
const secondEvents = await readAll(second.id);
// endregion scenario

// region compare
const response = await fetch(`${backend.url}/v1/sessions/${first.session_id}/messages`, {
  headers,
});
const { messages } = (await response.json()) as { messages: Message[] };
console.log('① 会话消息（GET /v1/sessions/{session_id}/messages）：');
for (const message of messages) {
  const run = message.run_id === first.id ? '第一轮' : '第二轮';
  console.log(`   ${run} ${message.role.padEnd(9)} ${message.content.slice(0, 40)}`);
}
console.log(`② 第二轮的事件（GET /v1/runs/{run_id}/events，从头读）：`);
const types = secondEvents.map((event) => event.type);
for (let index = 0; index < types.length; index += 3) {
  console.log(`   ${types.slice(index, index + 3).join('、')}`);
}
const fromEvents = new Set(
  secondEvents.flatMap((event) =>
    event.type === 'message.completed' ? [event.data.message_id] : [],
  ),
);
const overlap = messages.filter(
  (message) => message.role === 'assistant' && fromEvents.has(message.id),
);
console.log(
  `③ 两边都有的回复：${overlap.map((message) => `「${message.content}」`).join('、')}，message_id 相同`,
);
console.log('④ 只在事件里：工具的参数、确认的过程（tool.requested、tool.approval_*）');
// endregion compare

await backend.stop();
await mock.close();
