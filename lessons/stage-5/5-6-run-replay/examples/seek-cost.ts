import type { AgentEvent } from '../solution/src/events.ts';
import { append, emptyReplay, frameAt } from '../solution/src/projectReplay.ts';
import { emptyLog, receive, view } from '../solution/src/timeline.ts';

/** 这次拖动用到了哪些事件：投影应用一条事件，一定会读它的 type */
const touched = new Set<number>();

function counted(event: AgentEvent): AgentEvent {
  const { type } = event;
  return Object.defineProperty(event, 'type', {
    enumerable: true,
    get: () => {
      touched.add(event.seq);
      return type;
    },
  });
}

const STEPS = 1000;
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms).toISOString();
const events: AgentEvent[] = [{ seq: 1, run_id: 'run', at: at(0), type: 'run.started', data: {} }];
for (let index = 0; index < STEPS; index += 1) {
  const call_id = `call_${index}`;
  const data = { call_id, name: 'calculator', arguments: { expression: `650 * ${index}` } };
  const seq = events.length + 1;
  events.push({ seq, run_id: 'run', at: at(index * 100 + 50), type: 'tool.requested', data });
  const result = { value: 650 * index };
  events.push({
    seq: seq + 1,
    run_id: 'run',
    at: at(index * 100 + 100),
    type: 'tool.completed',
    data: { call_id, result },
  });
}
events.forEach(counted);

// region cost
const replay = append(emptyReplay('run'), events);
const drag = Array.from({ length: 100 }, (_, index) => (replay.durationMs / 100) * (index + 1));

let applied = 0;
for (const playMs of drag) {
  touched.clear();
  const count = replay.entries.filter((entry) => entry.playMs <= playMs).length;
  let log = emptyLog('run');
  for (const event of events.slice(0, count)) log = receive(log, [event]);
  view(log);
  applied += touched.size;
}
console.log(`从第 1 条开始算：拖动 100 次，应用事件 ${applied} 次`);

applied = 0;
for (const playMs of drag) {
  touched.clear();
  frameAt(replay, playMs);
  applied += touched.size;
}
console.log(`从检查点继续算：拖动 100 次，应用事件 ${applied} 次`);

const first = replay.checkpoints[1]!.log.run.tools[0];
const last = replay.checkpoints.at(-1)!.log.run.tools[0];
console.log(`检查点 ${replay.checkpoints.length} 份，第一个工具行是同一个对象：${first === last}`);
// endregion cost
