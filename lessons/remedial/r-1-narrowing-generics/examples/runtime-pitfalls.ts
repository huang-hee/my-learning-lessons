// 类型只在编译时起作用：三种「编译通过、运行出错」的情况。
// 在课程目录下运行：node examples/runtime-pitfalls.ts

import {
  summarize,
  type AgentEvent,
  type EventType,
  type MessageDelta,
} from '../solution/src/events.ts';

// region unknown-event
// 服务端后来加了 tool.failed，这个客户端的 AgentEvent 里还没有它
const line =
  '{"seq":4,"run_id":"run_1","at":"2026-01-01T00:00:00Z","type":"tool.failed","data":{"call_id":"call_1","error":{"code":"tool_timeout","message":"超时"}}}';

console.log('① 直接把 JSON.parse 的结果当成 AgentEvent：');
try {
  const event = JSON.parse(line) as AgentEvent;
  console.log('   ', summarize(event));
} catch (error) {
  console.log('    抛出异常：', (error as Error).message);
}

const KNOWN_TYPES = new Set<string>([
  'run.started',
  'message.delta',
  'tool.requested',
  'tool.completed',
  'run.completed',
  'run.failed',
  'run.cancelled',
] satisfies EventType[]);

/** 进入程序的边界：只放行认识的事件类型，其余按规格忽略 */
function isKnownEvent(value: unknown): value is AgentEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    KNOWN_TYPES.has(value.type)
  );
}

console.log('② 先用 isKnownEvent 过滤：');
const parsed: unknown = JSON.parse(line);
console.log('   ', isKnownEvent(parsed) ? summarize(parsed) : '不认识的事件，忽略');
// endregion unknown-event

// region as-cast
/** 没有判断 type，直接断言成 MessageDelta */
function readDelta(event: AgentEvent): string {
  return (event as MessageDelta).data.delta;
}

const completed: AgentEvent = {
  seq: 5,
  run_id: 'run_1',
  at: '2026-01-01T00:00:01Z',
  type: 'run.completed',
  data: { output: '结果是 2' },
};
console.log('③ 用 as 把 run.completed 当成 message.delta 读：');
console.log('    readDelta 返回', readDelta(completed));
// endregion as-cast
