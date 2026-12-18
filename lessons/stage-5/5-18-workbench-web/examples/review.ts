import { demoKnowledge, sessions } from '../solution/src/demo-knowledge.ts';
import { project } from '../solution/src/projection.ts';
import { RunEngine } from '../solution/src/run-engine.ts';

const engine = new RunEngine(demoKnowledge);
const session = sessions[0];
await engine.start(session, session.question);
const run = engine.getRun(session.id);
if (!run) throw new Error('未启动核对任务');
const live = project(run.id, run.entries);
const [citation] = live.citations;
if (!citation || !live.approval) throw new Error('核对没有进入审批状态');

// #region review
await engine.readSource(session.id, run.id, citation);
console.log(
  `原文：${citation.doc_id} v${citation.version} · ${engine.getSource(session.id).excerpt}`,
);
engine.decide(session.id, run.id, live.approval.callId, 'approve', {
  title: '财务差旅通知',
  body: live.answer,
});
console.log(`实时：${project(run.id, run.entries).report?.title}`);
console.log(`回放第 1 步：${project(run.id, run.entries, 1).citations.length} 条引用`);
console.log(`回放第 4 步：${project(run.id, run.entries, 4).approval?.args.title}`);
// #endregion review
