// pnpm lesson demo R.1 运行这个脚本：用一次任务的事件试一遍 events.ts 里的函数，
// 再请编译器说出几个关键位置的类型。--mine 时用的是 workspace/R.1 里自己的代码。
import { join } from 'node:path';
import type * as Module from '../solution/src/events.ts';
import { previewTypes } from './preview-types.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learnerFile = join(target, 'src', 'events.ts');
const { isTerminal, summarize, pickEvents } = (await import(learnerFile)) as typeof Module;

const base = { run_id: 'run_demo', at: '2026-01-01T00:00:00Z' };
const events: Module.AgentEvent[] = [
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

console.log('第 1 幕：summarize 逐个说明一次任务的事件');
for (const event of events) {
  console.log(`  #${event.seq} ${event.type.padEnd(15)} ${summarize(event)}`);
}

console.log('\n第 2 幕：isTerminal 找出终态事件');
const terminal = events.filter((event) => isTerminal(event)).map((event) => `#${event.seq}`);
console.log(`  终态事件：${terminal.join('、') || '（没有）'}`);

console.log('\n第 3 幕：pickEvents 挑出 tool.requested');
const picked = pickEvents(events, 'tool.requested');
console.log(`  运行结果：${picked.map((event) => `#${event.seq}`).join('、')}`);

// 编译器眼里的类型：起始代码在这里只能给出宽泛的类型，改好之后会精确到具体的事件
const preview = previewTypes(
  learnerFile,
  `import { isTerminal, pickEvents, type AgentEvent } from 'learner';
declare const events: AgentEvent[];
declare const event: AgentEvent;
const picked = pickEvents(events, 'tool.requested');
if (isTerminal(event)) {
  const terminal = event;
}`,
);
console.log(`  编译器看到的返回类型：${preview.types.get('picked') ?? '（取不到）'}`);

console.log('\n第 4 幕：if (isTerminal(event)) 里，event 是什么类型');
console.log(`  ${preview.types.get('terminal') ?? '（取不到）'}`);
for (const error of preview.errors) console.log(`  类型错误：${error}`);
