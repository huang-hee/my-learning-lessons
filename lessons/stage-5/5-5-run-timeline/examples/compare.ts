import { origin, recordings } from '../solution/src/recordings.ts';
import { buildTimeline } from '../solution/src/timeline.ts';

const [travel, cancelled] = recordings;

// region compare
const prefix = travel.events.slice(0, 5);
const replay = [...prefix, ...prefix, ...cancelled.events];
const pending = buildTimeline(travel.id, replay, origin + 1250);
const done = buildTimeline(travel.id, travel.events, origin + 5000);
const aborted = buildTimeline(cancelled.id, replay, origin + 5000);

console.log(`重复与跨任务投递：${replay.length} 个事件，${pending.tools.length} 条工具行`);
for (const [label, run] of [
  ['取样中', pending],
  ['已完成', done],
  ['已取消', aborted],
] as const) {
  const note = run.tools.find((tool) => tool.name === 'save_note');
  const approval = note?.approvals[0];
  console.log(
    `${label}：任务 ${run.durationMs} ms，笔记 ${note?.durationMs} ms，确认 ${approval?.durationMs} ms（${approval?.status}）`,
  );
}
// endregion compare
