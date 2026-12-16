// 同一串事件，分别交给 1.9 的 reduceRun 和第 2 步扩展后的 reduceRun，看界面能排出什么顺序。
// 在课程目录 lessons/stage-1/1-14-streaming-chat-client 下运行：node examples/order.ts
import type { AgentEvent } from '../solution/src/events.ts';
import * as extended from '../solution/src/runState.ts';
import * as original from '../starter/src/runState.ts';

// region events
// 模型先说一句话，再调用工具，拿到结果后又说一句话
let seq = 0;
const at = '2025-01-01T08:00:00.000Z';
const event = (type: string, data: Record<string, unknown> = {}) =>
  ({ seq: (seq += 1), run_id: 'run_demo', type, at, data }) as AgentEvent;

const events: AgentEvent[] = [
  event('run.started'),
  event('message.delta', { message_id: 'msg_1', delta: '我先算一下。' }),
  event('message.completed', { message_id: 'msg_1', content: '我先算一下。' }),
  event('tool.requested', {
    call_id: 'call_1',
    name: 'calculator',
    arguments: { expression: '1+2' },
  }),
  event('tool.completed', { call_id: 'call_1', result: { value: 3 } }),
  event('message.delta', { message_id: 'msg_2', delta: '结果是 3。' }),
  event('message.completed', { message_id: 'msg_2', content: '结果是 3。' }),
  event('run.completed', { output: '结果是 3。' }),
];
// endregion events

// region replay
const before = events.reduce(original.reduceRun, original.initialRun);
const after = events.reduce(extended.reduceRun, extended.initialRun);

// 1.9 的状态只有两个列表：先列回复、再列工具调用，是界面最顺手的写法
const fromLists = [
  ...before.messages.map((message) => `「${message.text}」`),
  ...before.toolCalls.map((call) => `[${call.name}]`),
];
// 扩展后按 timeline 的顺序排
const fromTimeline = after.timeline.map((entry) =>
  entry.kind === 'message'
    ? `「${after.messages.find((message) => message.id === entry.id)!.text}」`
    : `[${after.toolCalls.find((call) => call.callId === entry.callId)!.name}]`,
);
// endregion replay

console.log(`① 1.9 的状态，按 messages、toolCalls 两个列表显示：${fromLists.join(' → ')}`);
console.log(`② 加上 timeline，按事件先后显示：${fromTimeline.join(' → ')}`);
console.log(
  `   timeline：${after.timeline.map((entry) => (entry.kind === 'message' ? entry.id : entry.callId)).join(' → ')}`,
);
