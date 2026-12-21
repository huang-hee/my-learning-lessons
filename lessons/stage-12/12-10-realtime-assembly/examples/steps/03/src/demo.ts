import { createGateway, type Frame, type Topic, type TopicEvent } from './index.ts';

const run = 'run:report';
const session = 'session:north';
const history = new Map<Topic, TopicEvent[]>();
const gateway = createGateway({
  runBufferSize: 2,
  readAfter(topic, after) {
    console.log(`读取 ${topic}，游标 ${after}`);
    return (history.get(topic) ?? []).filter((event) => event.seq > after);
  },
});
const at = '2026-01-01T00:00:00Z';
const runEvent = (seq: number): TopicEvent => ({ seq, event: 'run.progress', at, data: { seq } });
const notice = (seq: number): TopicEvent => ({
  seq,
  event: 'run.created',
  at,
  data: { run_id: `run_${seq}`, input: '整理运行报告' },
});
function print(label: string, frame: Frame): void {
  if (frame.type === 'event') console.log(`${label} ${frame.id} ← ${frame.event} #${frame.seq}`);
  if (frame.type === 'resync_required') {
    console.log(`${label} ${frame.id} ← resync_required @${frame.last_seq}`);
  }
}
let writable = true;
gateway.open('fast', { writable: () => true, send: (frame) => print('快连接', frame) });
gateway.open('slow', { writable: () => writable, send: (frame) => print('慢连接', frame) });
gateway.subscribe('fast', 'timeline', run);
gateway.subscribe('fast', 'runs', session);
gateway.subscribe('slow', 'timeline', run);

console.log('第 1 幕　同一连接同时收任务和会话');
gateway.receive(run, runEvent(1));
gateway.receive(session, notice(1));

console.log('第 2 幕　收到 4 之前漏了 3');
gateway.receive(run, runEvent(2));
history.set(run, [1, 2, 3, 4].map(runEvent));
gateway.receive(run, runEvent(4));

console.log('第 3 幕　积压超过缓存后从历史接回');
writable = false;
for (const seq of [5, 6, 7]) gateway.receive(run, runEvent(seq));
history.set(run, [1, 2, 3, 4, 5, 6, 7].map(runEvent));
writable = true;
gateway.drain('slow');
gateway.subscribe('slow', 'timeline', run, 4);

console.log('第 4 幕　Redis 重连时发现漏掉的会话通知');
history.set(session, [notice(1), notice(2)]);
gateway.reconnectSessions();
