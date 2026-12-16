// 示例：pnpm lesson demo 1.9 运行这个脚本，--mine 换成自己的代码。
// 用一次真实任务录下的事件驱动 reduceRun，分幕演示正常回放、重复、缺口、非法事件和终态。
import type { AgentEvent } from './events.ts';
import { recordedEvents } from './recorded.ts';
import {
  canApprove,
  canCancel,
  canSend,
  initialRun,
  reduceRun,
  type RunState,
} from './runState.ts';

function describe(state: RunState): string {
  const tools = state.toolCalls.map((call) => `${call.name} ${call.status}`).join('、') || '无';
  const text = state.messages.map((message) => message.text).join('') || '（无）';
  const extra = [
    state.needsResync ? 'needsResync' : '',
    state.illegalEvents.length > 0 ? `非法事件 ${state.illegalEvents.length} 个` : '',
  ].filter((item) => item !== '');
  return `status=${state.status} lastSeq=${state.lastSeq} 工具=${tools} 文字=${text}${extra.length > 0 ? ` ${extra.join(' ')}` : ''}`;
}

function replay(events: readonly AgentEvent[], from: RunState = initialRun): RunState {
  return events.reduce(reduceRun, from);
}

function event(seq: number): AgentEvent {
  const found = recordedEvents.find((item) => item.seq === seq);
  if (found === undefined) throw new Error(`录下的事件里没有序号 ${seq}`);
  return found;
}

console.log('① 按顺序应用一次真实任务的 8 个事件');
let state = initialRun;
for (const item of recordedEvents) {
  state = reduceRun(state, item);
  console.log(`   ${String(item.seq).padStart(2)} ${item.type.padEnd(22)} → ${describe(state)}`);
}

console.log('② 同一个事件收到两次（重连时的重复投递）');
const delta = replay(recordedEvents.slice(0, 6));
console.log(`   收到 1～6：${describe(delta)}`);
console.log(`   6 号再来一次：${describe(reduceRun(delta, event(6)))}`);

console.log('③ 漏了一个事件：收到 1～3 后直接来了 5');
const gap = reduceRun(replay(recordedEvents.slice(0, 3)), event(5));
console.log(`   ${describe(gap)}`);

console.log('④ 当前状态下不该发生的事件：等待确认时又来一个 run.started');
const waiting = replay(recordedEvents.slice(0, 3));
const illegal: AgentEvent = { ...event(1), seq: 4 };
try {
  const after = reduceRun(waiting, illegal);
  console.log(`   ${describe(after)}`);
  console.log(`   记下的非法事件：${JSON.stringify(after.illegalEvents)}`);
} catch (error) {
  console.log(`   抛出了异常：${error instanceof Error ? error.message : String(error)}`);
}

console.log('⑤ 任务结束后又来一段文字');
const finished = replay(recordedEvents);
const late: AgentEvent = {
  seq: 9,
  run_id: event(6).run_id,
  type: 'message.delta',
  at: event(8).at,
  data: { message_id: 'msg_MIus0xsJZ_rcxT07', delta: '（迟到的文字）' },
};
console.log(`   ${describe(reduceRun(finished, late))}`);

console.log('⑥ 按钮能不能点');
const callId = 'call_Qk-pDoTn5hzcPQPr';
for (const [label, current] of [
  ['刚创建', initialRun],
  ['等待确认', waiting],
  ['已完成', finished],
] as const) {
  console.log(
    `   ${label}：发送 ${canSend(current)}，停止 ${canCancel(current)}，批准 save_note ${canApprove(current, callId)}`,
  );
}
