// 对着真实的 Agent 服务（2.19 的参考实现）和模拟模型，看断开、续传、204 和心跳。
// 在课程目录 lessons/stage-1/1-11-stream-resume 下运行：node examples/resume-real.ts
import { startAgentBackend } from '@mll/lesson-kit/vite-agent';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import type { AgentEvent, Run } from '../solution/src/events.ts';
import { readEvents } from '../solution/src/readEvents.ts';

const mock = await startMockLlm(); // 随机端口，不影响别的服务
// 心跳间隔调短到 300 毫秒，第 ④ 幕才看得到；默认是 15 秒
const backend = await startAgentBackend({
  llmBaseUrl: mock.baseUrl,
  env: { HEARTBEAT_MS: '300' },
});
const auth = { Authorization: `Bearer ${backend.apiKey}` };

async function createRun(input: string): Promise<Run> {
  const response = await fetch(`${backend.url}/v1/runs`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
  });
  return ((await response.json()) as { run: Run }).run;
}

async function getRun(id: string): Promise<Run> {
  const response = await fetch(`${backend.url}/v1/runs/${id}`, { headers: auth });
  return ((await response.json()) as { run: Run }).run;
}

function events(id: string, lastEventId?: number, signal?: AbortSignal) {
  return fetch(`${backend.url}/v1/runs/${id}/events`, {
    headers: {
      ...auth,
      ...(lastEventId === undefined ? {} : { 'Last-Event-ID': String(lastEventId) }),
    },
    signal,
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// region disconnect
console.log('① 收到 3 个事件后断开连接');
const run = await createRun('[[scenario:text]] 讲讲流式输出');
const controller = new AbortController();
const first = await events(run.id, undefined, controller.signal);
let lastSeq = 0;
for await (const { data } of readEvents(first.body!)) {
  lastSeq = (JSON.parse(data) as AgentEvent).seq;
  if (lastSeq === 3) break; // break 结束读取，连接随之关闭
}
controller.abort();
const right = await getRun(run.id);
console.log(`   刚断开：status=${right.status} last_seq=${right.last_seq}`);
await sleep(1500);
const later = await getRun(run.id);
console.log(`   1.5 秒后：status=${later.status} last_seq=${later.last_seq}`);
// endregion disconnect

// region resume
console.log(`② 带 Last-Event-ID: ${lastSeq} 重连`);
const resumed = await events(run.id, lastSeq);
const seqs: number[] = [];
for await (const { data } of readEvents(resumed.body!)) {
  seqs.push((JSON.parse(data) as AgentEvent).seq);
}
console.log(`   收到 ${seqs.length} 个事件：${seqs[0]}～${seqs.at(-1)}，读完后服务端关闭了连接`);

console.log(`③ 带 Last-Event-ID: ${later.last_seq} 再连一次`);
const ended = await events(run.id, later.last_seq);
console.log(`   ${ended.status}，响应体为空：${(await ended.text()) === ''}`);
// endregion resume

// region heartbeat
console.log('④ 任务在等确认，连接空闲时的原文');
const waiting = await createRun('[[scenario:tool-approval]] 帮我记一下购物清单');
const idle = new AbortController();
const raw = await events(waiting.id, undefined, idle.signal);
const decoder = new TextDecoder();
let text = '';
setTimeout(() => idle.abort(), 1000);
try {
  for await (const chunk of raw.body!) text += decoder.decode(chunk, { stream: true });
} catch {
  // 1 秒后主动断开
}
const lines = text.split('\n').filter((line) => line.startsWith(':') || line.startsWith('event:'));
console.log(`   ${lines.join(' | ')}`);
// endregion heartbeat

// region errors
console.log('⑤ 重连多少次都没用的错误');
const missing = await events('run_does_not_exist');
console.log(`   不存在的任务：${missing.status} ${await missing.text()}`);
const noKey = await fetch(`${backend.url}/v1/runs/${run.id}/events`);
console.log(`   不带密钥：${noKey.status} ${await noKey.text()}`);
// endregion errors

await backend.stop();
await mock.close();
