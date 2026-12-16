// pnpm lesson demo R.2 运行这个脚本：用一次任务的事件试一遍事件总线，
// 再请编译器说出回调参数的类型。--mine 时用的是 workspace/R.2 里自己的代码。
import { join } from 'node:path';
import type * as Module from '../solution/src/bus.ts';
import type { AgentEvent } from '../solution/src/events.ts';
import { previewTypes } from './preview-types.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learnerFile = join(target, 'src', 'bus.ts');
const { createBus } = (await import(learnerFile)) as typeof Module;

const base = { run_id: 'run_demo', at: '2026-01-01T00:00:00Z' };
const events: AgentEvent[] = [
  { ...base, seq: 1, type: 'run.started', data: {} },
  { ...base, seq: 2, type: 'message.delta', data: { message_id: 'msg_1', delta: '我来算一下' } },
  {
    ...base,
    seq: 3,
    type: 'tool.requested',
    data: { call_id: 'call_1', name: 'calculator', arguments: { expression: '6*7' } },
  },
  { ...base, seq: 4, type: 'tool.completed', data: { call_id: 'call_1', result: { value: 42 } } },
  { ...base, seq: 5, type: 'message.delta', data: { message_id: 'msg_2', delta: '结果是 42' } },
  { ...base, seq: 6, type: 'run.completed', data: { output: '结果是 42' } },
];

console.log('第 1 幕：三个订阅，依次 emit 一次任务的 6 个事件');
const bus = createBus<AgentEvent>();
bus.on('message.delta', (event) =>
  console.log(`  [message.delta] #${event.seq} ${event.data.delta}`),
);
bus.on('tool.*', (event) => console.log(`  [tool.*]        #${event.seq} ${event.type}`));
const off = bus.once('run.*', (event) =>
  console.log(`  [once run.*]    #${event.seq} ${event.type}`),
);
for (const event of events) bus.emit(event);

console.log('\n第 2 幕：once 已经触发过，再取消一次也没有影响；再 emit 一个 run.completed');
off();
bus.emit({ ...base, seq: 7, type: 'run.completed', data: { output: '又一次' } });
console.log('  （上面没有新的输出才对）');

console.log('\n第 3 幕：编译器眼里的回调参数');
const preview = previewTypes(
  learnerFile,
  `import { createBus } from 'learner';
import type { AgentEvent } from './events.ts';
const bus = createBus<AgentEvent>();
bus.on('tool.requested', (event) => {
  const exact = event;
});
bus.on('tool.*', (event) => {
  const wildcard = event;
});`,
);
console.log(`  on('tool.requested')：${preview.types.get('exact') ?? '（取不到）'}`);
console.log(`  on('tool.*')：${preview.types.get('wildcard') ?? '（取不到）'}`);
for (const error of preview.errors) console.log(`  类型错误：${error}`);
