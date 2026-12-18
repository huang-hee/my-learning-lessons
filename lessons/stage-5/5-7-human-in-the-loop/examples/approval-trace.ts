import { createAgent, evidence, runs } from '../solution/src/localAgent.ts';

const agent = createAgent(async () => {});
const key = { run_id: runs[0]!.id, call_id: 'call_save_note' };
const first = await agent.approve(key, {
  decision: 'approve',
  arguments: { title: '核对后的报销提醒', content: evidence.quote },
});
const second = await agent.approve(key, {
  decision: 'approve',
  arguments: { title: '重复点击后改了标题', content: '这份修改没有生效。' },
});
const third = await agent.approve(key, { decision: 'reject' });

console.log('同意 →', first.status);
console.log('再次同意但传了不同参数 →', second.status);
const events = agent.getSnapshot().filter((event) => event.run_id === key.run_id);
const resolutions = events.filter((event) => event.type === 'tool.approval_resolved');
console.log('决定事件条数 →', resolutions.length);
console.log('生效标题 →', resolutions[0]?.data.arguments.title);
console.log('改为拒绝 →', third.status, 'code' in third ? third.code : '');
