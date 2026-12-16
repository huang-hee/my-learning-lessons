// 对着真实的 Agent 服务（2.19 的参考实现）和模拟模型，看确认接口的几种响应。
// 在课程目录 lessons/stage-1/1-10-tool-call-approval 下运行：node examples/approval-flow.ts
import { startAgentBackend } from '@mll/lesson-kit/vite-agent';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import type { AgentEvent, Run } from '../solution/src/events.ts';
import { readEvents } from '../solution/src/readEvents.ts';

const mock = await startMockLlm(); // 随机端口，不影响别的服务
const backend = await startAgentBackend({ llmBaseUrl: mock.baseUrl });
const headers = { Authorization: `Bearer ${backend.apiKey}`, 'Content-Type': 'application/json' };
const started = Date.now();
const elapsed = () => `${String(Date.now() - started).padStart(4)}ms`;

async function post(path: string, body: unknown) {
  const response = await fetch(`${backend.url}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** 事件里和本节有关的字段，省掉随机生成的 id */
function brief(event: AgentEvent): string {
  switch (event.type) {
    case 'tool.approval_resolved':
      return `${event.data.decision} ${JSON.stringify(event.data.arguments)}`;
    case 'tool.completed':
      return JSON.stringify(event.data.result).replace(/:"note_[^"]+"/, ':"note_…"');
    case 'tool.failed':
      return event.data.error.code;
    case 'message.delta':
      return event.data.delta;
    case 'message.completed':
      return event.data.content;
    case 'run.completed':
      return event.data.output;
    default:
      return '';
  }
}

/** 发起一个 tool-approval 场景的任务，读事件直到需要确认；之后的事件在后台继续打印 */
async function waitForApproval() {
  const { body } = await post('/v1/runs', {
    input: '[[scenario:tool-approval]] 帮我记一下购物清单',
  });
  const run = body['run'] as Run;
  const response = await fetch(`${backend.url}/v1/runs/${run.id}/events`, { headers });
  const events = readEvents(response.body!);
  // 不用 for await 再 break：break 会结束生成器、断开连接，后面的事件就收不到了
  let callId = '';
  while (callId === '') {
    const next = await events.next();
    if (next.done === true) throw new Error('没等到 tool.approval_required，连接就结束了');
    const event = JSON.parse(next.value.data) as AgentEvent;
    if (event.type === 'tool.approval_required') {
      callId = event.data.call_id;
      console.log(
        `   ${elapsed()} 事件 ${event.seq} ${event.type} ${JSON.stringify(event.data.arguments)}`,
      );
    }
  }
  const rest = (async () => {
    for await (const { data } of events) {
      const event = JSON.parse(data) as AgentEvent;
      console.log(`   ${elapsed()} 事件 ${event.seq} ${event.type} ${brief(event)}`);
    }
  })();
  return { runId: run.id, path: `/v1/runs/${run.id}/approvals/${callId}`, rest };
}

function show(what: string, response: { status: number; body: Record<string, unknown> }) {
  const run = response.body['run'] as Run | undefined;
  const detail =
    run === undefined ? JSON.stringify(response.body['error']) : `run.status=${run.status}`;
  console.log(`   ${elapsed()} ${what} → ${response.status} ${detail}`);
}

// region approve
console.log('① 批准：响应先回来，工具的结果随后在事件流里');
const first = await waitForApproval();
show('POST approve', await post(first.path, { decision: 'approve' }));
await first.rest;
// endregion approve

// region invalid
console.log('② 改参数：arguments 会整个替换原参数');
const second = await waitForApproval();
show(
  '只发改过的 title',
  await post(second.path, { decision: 'approve', arguments: { title: '周末采购' } }),
);
show(
  'title 改成空字符串',
  await post(second.path, {
    decision: 'approve',
    arguments: { title: '', content: '牛奶、鸡蛋、面包' },
  }),
);
// endregion invalid

// region conflict
console.log('③ 同一个调用提交两次');
show('reject', await post(second.path, { decision: 'reject' }));
show('再 reject 一次', await post(second.path, { decision: 'reject' }));
show('又来一个 approve', await post(second.path, { decision: 'approve' }));
await second.rest;
// endregion conflict

await backend.stop();
await mock.close();
