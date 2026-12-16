// 散落的布尔值会组合出不存在的状态，一个 status 字段加 reducer 不会。
// 在课程目录 lessons/stage-1/1-9-run-state-machine 下运行：node examples/flags-vs-status.ts
import type { AgentEvent } from '../solution/src/events.ts';
import { initialRun, reduceRun } from '../solution/src/runState.ts';

const at = '2025-01-01T08:00:00.000Z';
const events: AgentEvent[] = [
  { seq: 1, run_id: 'run_1', type: 'run.started', at, data: {} },
  {
    seq: 2,
    run_id: 'run_1',
    type: 'message.delta',
    at,
    data: { message_id: 'msg_1', delta: '正在' },
  },
  {
    seq: 3,
    run_id: 'run_1',
    type: 'run.failed',
    at,
    data: { error: { code: 'llm_timeout', message: '模型请求超时' } },
  },
  // 重连后服务端又补发了一次 2 号事件
  {
    seq: 2,
    run_id: 'run_1',
    type: 'message.delta',
    at,
    data: { message_id: 'msg_1', delta: '正在' },
  },
];

// region flags
// 每种事件各管几个布尔值，看起来每个处理函数都没错
const flags = { isLoading: false, isError: false, text: '' };

function onEvent(event: AgentEvent) {
  switch (event.type) {
    case 'run.started':
      flags.isLoading = true;
      break;
    case 'message.delta':
      flags.isLoading = true; // 有文字进来，说明还在生成
      flags.text += event.data.delta;
      break;
    case 'run.failed':
      flags.isLoading = false;
      flags.isError = true;
      break;
    default:
      break;
  }
}
// endregion flags

console.log('① 散落的布尔值');
for (const event of events) {
  onEvent(event);
  console.log(
    `   ${event.seq} ${event.type.padEnd(14)} isLoading=${flags.isLoading} isError=${flags.isError} 文字=${flags.text}`,
  );
}
if (flags.isLoading && flags.isError) console.log('   页面上同时出现了转圈和错误提示');

console.log('② 一个 status 加 reduceRun');
let state = initialRun;
for (const event of events) {
  state = reduceRun(state, event);
  const text = state.messages.map((message) => message.text).join('');
  console.log(`   ${event.seq} ${event.type.padEnd(14)} status=${state.status} 文字=${text}`);
}
