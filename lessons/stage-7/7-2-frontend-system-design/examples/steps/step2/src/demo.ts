import { receive, recoverDraft, scheduleProjection } from './index.ts';
import type { RunView, SavedDraft, StreamEvent } from './index.ts';

let view: RunView = { runId: 'travel', seq: 0, text: '', status: 'running' };

function apply(event: StreamEvent): void {
  const result = receive(view, event);
  view = result.view;
  console.log(`收到 ${event.seq} → 游标 ${view.seq}｜${view.status}｜${view.text || '无文字'}`);
  if (result.resumeAfter !== null) console.log(`从游标 ${result.resumeAfter} 续传`);
}

console.log('① 断线重放：重复 1，先到 3，再补 2、3');
const first: StreamEvent = { runId: 'travel', seq: 1, type: 'delta', text: '住宿每晚' };
const end: StreamEvent = { runId: 'travel', seq: 3, type: 'terminal', status: 'completed' };
apply(first);
apply(first);
apply(end);
apply({ runId: 'travel', seq: 2, type: 'delta', text: '最高可报 650 元。' });
apply(end);

console.log('\n② 草稿冲突：引用已经同步，摘要两边都改');
const base: SavedDraft = {
  revision: 'draft-8',
  blocks: { summary: '请核对制度。', evidence: 'travel/expense-policy/1' },
};
const local = { ...base.blocks, summary: '每晚最高 650 元，待核对例外。' };
const remote = {
  revision: 'draft-9',
  blocks: { summary: '超额请人工复核。', evidence: 'travel/expense-policy/2' },
};
const conflict = recoverDraft(base, local, remote);
if (conflict.kind === 'conflict') {
  console.log(
    `保留两边｜本地「${conflict.local.summary}」｜服务端「${conflict.remote.blocks.summary}」`,
  );
} else {
  console.log(`可保存｜基于 ${conflict.expectedRevision}｜${conflict.blocks.summary}`);
}
const ready = recoverDraft(base, local, {
  ...remote,
  blocks: { ...remote.blocks, summary: base.blocks.summary },
});
if (ready.kind === 'ready') {
  console.log(`分块合并｜基于 ${ready.expectedRevision}｜${ready.blocks.evidence}`);
}

console.log('\n③ 阅读历史：流内合批，终态立即显示，保留阅读位置');
const input = { elapsedMs: 12, maxWaitMs: 50, pending: true, terminal: false, pinned: false };
for (const terminal of [false, true]) {
  const decision = scheduleProjection({ ...input, terminal });
  console.log(`终态=${terminal}｜提交=${decision.commit}｜跟随末尾=${decision.followTail}`);
}
