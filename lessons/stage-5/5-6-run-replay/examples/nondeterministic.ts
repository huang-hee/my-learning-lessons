import type { AgentEvent } from '../solution/src/events.ts';
import { recordings } from '../solution/src/recordings.ts';

// region policy
// 录制那天查到的是 650 元，后来制度改了
let policy = 650;
const lookup = () => `每晚 ${policy} 元`;
let clock = Date.parse('2026-01-01T00:00:13.500Z');
let nextId = 1;
// endregion policy

// region impure
/** 三处都从日志以外的地方取值 */
function impure(events: readonly AgentEvent[]) {
  const asked = events.find((event) => event.type === 'tool.approval_required')!;
  const waited = (clock - Date.parse(asked.at)) / 1000;
  return `等了 ${waited} 秒，行标识 row_${nextId++}，上限：${lookup()}`;
}

/** 只用日志和游标 */
function pure(events: readonly AgentEvent[], cursorMs: number) {
  const asked = events.find((event) => event.type === 'tool.approval_required')!;
  const waited = (cursorMs - Date.parse(asked.at)) / 1000;
  const { content } = asked.data.arguments as { content: string };
  return `等了 ${waited} 秒，行标识 ${asked.run_id}/${asked.seq}，上限：${content}`;
}
// endregion impure

// region twice
const events = recordings[0].events.filter((event) => event.run_id === recordings[0].id);
const cursorMs = Date.parse('2026-01-01T00:00:05.000Z');
console.log('当天回放，  取外面的值：', impure(events));
console.log('当天回放，  只用日志：  ', pure(events, cursorMs));

clock += 86_400_000;
policy = 700;
console.log('第二天回放，取外面的值：', impure(events));
console.log('第二天回放，只用日志：  ', pure(events, cursorMs));
// endregion twice
