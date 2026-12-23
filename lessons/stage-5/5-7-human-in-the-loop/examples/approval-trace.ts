import { waitingRun } from '../solution/src/demo.ts';
import { readReviews } from '../solution/src/review.ts';
import { createServer } from '../solution/src/server.ts';

const draft = { title: '差旅住宿标准', content: '住宿每晚最高报销 500 元。' };
const save = { callId: 'call_save_note', name: 'save_note', arguments: draft };
const { agent } = createServer({
  events: waitingRun('run_travel', save, Date.now()),
  now: () => Date.now(),
  wait: () => Promise.resolve(),
});
const key = { run_id: 'run_travel', call_id: 'call_save_note' };

const first = await agent.approve(key, { decision: 'approve', arguments: draft });
const second = await agent.approve(key, {
  decision: 'approve',
  arguments: { ...draft, content: '住宿每晚最高报销 650 元。' },
});
const third = await agent.approve(key, { decision: 'reject' });
const [review] = readReviews(key.run_id, await agent.readEvents(key.run_id, 0));

console.log('甲同意，参数写 500 元 →', first.status);
console.log('乙同意，参数写 650 元 →', second.status);
console.log('丙拒绝 →', third.status, 'code' in third ? third.code : '');
console.log('执行的参数 →', review?.final?.['content']);
