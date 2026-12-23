import type { AgentEvent } from '../solution/src/events.ts';
import type { RunTimeline } from '../solution/src/model.ts';
import { recordings } from '../solution/src/recordings.ts';
import { buildTimeline, emptyLog, receive, view } from '../solution/src/timeline.ts';

const [travel, cancelled] = recordings;

function print(label: string, run: RunTimeline): void {
  const tools = run.tools.map((tool) => `${tool.name}=${tool.status}`).join('，');
  console.log(`   ${label}：任务 ${run.status}；${tools}`);
}

// region naive
/** 顺手的写法：缺了的不管，能用几条用几条，任务结束时把没结果的都标成中断 */
function naive(events: readonly AgentEvent[]): Map<string, string> {
  const tools = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'tool.requested') tools.set(event.data.name, 'requested');
    if (event.type === 'tool.completed') {
      const name = event.data.call_id === 'call_calc' ? 'calculator' : 'save_note';
      tools.set(name, 'completed');
    }
    if (event.type === 'run.completed') {
      for (const [name, status] of tools)
        if (status !== 'completed') tools.set(name, 'interrupted');
    }
  }
  return tools;
}
// endregion naive

// region cases
const missing3 = travel.events.filter((event) => event.seq !== 3);
console.log('① 第 3 条（计算器的结果）没有收到');
console.log('   不管缺口：', [...naive(missing3)].map((pair) => pair.join('=')).join('，'));
const waiting = receive(emptyLog(travel.id), missing3);
print('停在缺口', view(waiting));
console.log(
  `   缺第 ${view(waiting).gap?.from} 条，重连时带 Last-Event-ID: ${view(waiting).lastSeq}`,
);
print('补到之后', view(receive(waiting, travel.events.slice(2, 3))));

console.log('② 同样的事件倒着到、重复到');
print('倒序加重复', buildTimeline(travel.id, [...travel.events, ...travel.events].reverse()));

console.log('③ 取消之后又收到完成');
const done = { type: 'run.completed', data: { output: '晚到的完成' } } as const;
const last = cancelled.events.at(-1)!;
const run = buildTimeline(cancelled.id, [...cancelled.events, { ...last, ...done, seq: 5 }]);
print('结论不变', run);
console.log('   没有采用：', JSON.stringify(run.illegalEvents));
// endregion cases
