// 回放到第 1 步。左边只截断了时间线，右边把截止序号交给投影。
import { demoKnowledge, sessions } from '../solution/src/demo-knowledge.ts';
import { project } from '../solution/src/projection.ts';
import { RunEngine } from '../solution/src/run-engine.ts';

const engine = new RunEngine(demoKnowledge);
await engine.start(sessions[0], sessions[0].question);
const run = engine.getRun(sessions[0].id)!;
const { callId } = project(run.id, run.entries).approval!;
const report = { title: '财务差旅通知', body: '住宿每晚 650 元。' };
engine.decide(sessions[0].id, run.id, callId, 'approve', report);

// #region cutoff
const cutoff = 1;
const events = run.entries.filter(({ event }) => event.seq <= cutoff);
const wrong = { events, view: project(run.id, run.entries) };
const right = { events, view: project(run.id, run.entries, cutoff) };
for (const [name, { events, view }] of Object.entries({ 只截时间线: wrong, 截止投影: right })) {
  console.log(`${name}：${events.length} 条事件，报告「${view.report?.title ?? '还没有'}」`);
}
// #endregion cutoff
