import { createElement, memo, useSyncExternalStore, type ReactElement } from 'react';
import { manualClock, type Clock } from '../solution/src/clock.ts';
import { elapsed, type RunTimeline, type ToolSpan } from '../solution/src/model.ts';
import { longRun, origin } from '../solution/src/recordings.ts';
import { buildTimeline, emptyLog, receive, view } from '../solution/src/timeline.ts';

type Jsdom = { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
// @ts-expect-error jsdom 没有自带类型声明
const { JSDOM } = (await import('jsdom')) as Jsdom;
const { window } = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window, document: window.document });
const { createRoot } = await import('react-dom/client');
const { flushSync } = await import('react-dom');
const container = window.document.getElementById('root')!;

let rendered = 0;
const mark = () => void (rendered += 1);

// region rows
function Row({ tool }: { tool: ToolSpan }): ReactElement {
  mark();
  return createElement('li', null, `${tool.name} ${tool.status}`);
}
const MemoRow = memo(Row);

function List({ run, row }: { run: RunTimeline; row: typeof Row }): ReactElement {
  return createElement(
    'ol',
    null,
    run.tools.map((tool) => createElement(row, { key: tool.callId, tool })),
  );
}
// endregion rows

// region append
const STEPS = 1000;
const APPEND = 100;
const events = longRun('run_long', STEPS + APPEND);
const loaded = 1 + STEPS * 2;

function measure(label: string, incremental: boolean, row: typeof Row): void {
  const root = createRoot(container);
  let log = receive(emptyLog('run_long'), events.slice(0, loaded));
  let applied = 0;
  flushSync(() => root.render(createElement(List, { run: view(log), row })));
  rendered = 0;
  for (let count = loaded + 1; count <= loaded + APPEND; count += 1) {
    let run: RunTimeline;
    if (incremental) {
      log = receive(log, events.slice(count - 1, count));
      run = view(log);
      applied += 1;
    } else {
      run = buildTimeline('run_long', events.slice(0, count));
      applied += count;
    }
    flushSync(() => root.render(createElement(List, { run, row })));
  }
  root.unmount();
  console.log(`   ${label}：处理事件 ${applied} 次，渲染行 ${rendered} 次`);
}

console.log(`① 已有 ${STEPS} 次调用，再逐条追加 ${APPEND} 条事件`);
measure('从头投影，普通行  ', false, Row);
measure('从头投影，memo 行 ', false, MemoRow as typeof Row);
measure('增量投影，普通行  ', true, Row);
measure('增量投影，memo 行 ', true, MemoRow as typeof Row);
// endregion append

// region tick
const last = receive(emptyLog('run_long'), events.slice(0, loaded + 1));

const neverChanges = () => () => {};
function TickingRow({ tool, clock }: { tool: ToolSpan; clock: Clock }): ReactElement {
  mark();
  const open = tool.endedAtMs === null;
  const now = useSyncExternalStore(open ? clock.subscribe : neverChanges, clock.now);
  return createElement('li', null, `${tool.name} ${elapsed(tool, now)}`);
}
const PropRow = memo(function PropRow({ tool, now }: { tool: ToolSpan; now: number }) {
  mark();
  return createElement('li', null, `${tool.name} ${elapsed(tool, now)}`);
});

const tools = view(last).tools;
const start = origin + STEPS * 100;
console.log(`② ${tools.length} 行里只有 1 行还没结束，时钟走 10 次`);

const byProp = createRoot(container);
const show = (now: number) =>
  flushSync(() =>
    byProp.render(tools.map((tool) => createElement(PropRow, { key: tool.callId, tool, now }))),
  );
show(start);
rendered = 0;
for (let tick = 1; tick <= 10; tick += 1) show(start + tick * 1000);
console.log(`   把当前时间当 prop 往下传：渲染行 ${rendered} 次`);
byProp.unmount();

const clock = manualClock(start);
const bySubscription = createRoot(container);
flushSync(() =>
  bySubscription.render(
    tools.map((tool) => createElement(TickingRow, { key: tool.callId, tool, clock })),
  ),
);
rendered = 0;
for (let tick = 1; tick <= 10; tick += 1) flushSync(() => clock.set(start + tick * 1000));
console.log(`   没结束的行自己订阅时钟：渲染行 ${rendered} 次`);
bySubscription.unmount();
// endregion tick
