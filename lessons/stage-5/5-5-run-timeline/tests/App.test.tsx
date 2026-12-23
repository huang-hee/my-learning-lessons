import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import { manualClock } from '../solution/src/clock.ts';
import type { AgentEvent } from '../solution/src/events.ts';
import { elapsed, type RunTimeline, type ToolSpan } from '../solution/src/model.ts';
import { longRun, origin, recordings } from '../solution/src/recordings.ts';
import type * as TimelineModule from '../solution/src/timeline.ts';
import type * as PanelModule from '../solution/src/TimelinePanel.tsx';
import type * as RefillModule from '../solution/src/useRefill.ts';
import { installLayout } from './fake-layout.ts';
import { check, requirement as declare, same, show, unmet } from './support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { buildTimeline, emptyLog, receive, view } = (await import(
  join(target, 'src', 'timeline.ts')
)) as typeof TimelineModule;
const { TimelinePanel } = (await import(
  join(target, 'src', 'TimelinePanel.tsx')
)) as typeof PanelModule;
const { useRefill } = (await import(join(target, 'src', 'useRefill.ts'))) as typeof RefillModule;

const requirement = (name: string, run: () => void | Promise<void>) => declare(name, target, run);
const LOGIC = 'src/timeline.ts';
const PANEL = 'src/TimelinePanel.tsx';
const TAIL = 'src/useTail.ts';
const GLUE = 'src/timeline.ts 或 src/TimelinePanel.tsx';

// jsdom 没有布局，也没有 scrollTo：每条用例都装上假的布局
let layout: ReturnType<typeof installLayout>;
beforeEach(() => {
  layout = installLayout();
});
afterEach(() => {
  cleanup();
  layout.uninstall();
});

const [travel, cancelled, failed] = recordings;
const time = (offset: number): number => origin + offset;
const seqs = (from: number, to: number) =>
  travel.events.filter((event) => event.seq >= from && event.seq <= to);
const without = (...missing: number[]) =>
  travel.events.filter((event) => !missing.includes(event.seq));

type Data<Kind extends AgentEvent['type']> = Extract<AgentEvent, { type: Kind }>['data'];
function event<Kind extends AgentEvent['type']>(
  seq: number,
  offset: number,
  type: Kind,
  data: Data<Kind>,
  runId = travel.id,
): AgentEvent {
  return { seq, run_id: runId, at: new Date(time(offset)).toISOString(), type, data } as AgentEvent;
}

function tool(run: RunTimeline, callId: string): ToolSpan | undefined {
  return run.tools.find((item) => item.callId === callId);
}
const statuses = (run: RunTimeline) => run.tools.map((item) => [item.callId, item.status]);

// ---- 页面 ----

type PanelProps = PanelModule.TimelinePanelProps;

function panel(run: RunTimeline, nowMs = run.endedAtMs ?? time(5000)) {
  const clock = manualClock(nowMs);
  const result = render(<TimelinePanel key={run.runId} run={run} clock={clock} />);
  return {
    update: (next: RunTimeline, more?: Pick<PanelProps, 'lost' | 'onReload' | 'childRuns'>) =>
      result.rerender(<TimelinePanel key={next.runId} run={next} clock={clock} {...more} />),
    advance: (ms: number) => act(() => clock.set(clock.now() + ms)),
  };
}

function button(name: string | RegExp, scene: string, where = PANEL): HTMLElement {
  const [control] = screen.queryAllByRole('button', { name });
  if (!control) {
    const names = screen
      .queryAllByRole('button')
      .map((item) => item.getAttribute('aria-label') ?? item.textContent);
    unmet(
      `${scene}，找不到要操作的按钮`,
      `有名为 ${String(name)} 的按钮`,
      names.length > 8 ? `页面上有 ${names.length} 个按钮，都不叫这个名字` : show(names),
      where,
    );
  }
  return control;
}

/** 名字对应的那一行里，除去它下面的内容，剩下的文字：耗时和状态。能不能折叠都读得到 */
function rowText(name: string, scene: string): string {
  const control = screen.queryAllByRole('button', { name })[0] ?? screen.queryAllByText(name)[0];
  const row = (control ?? button(name, scene)).closest('li')?.cloneNode(true) as
    HTMLElement | undefined;
  if (!row) return control?.textContent ?? '';
  const region = control?.getAttribute('aria-controls');
  if (region) row.querySelector(`[id="${region}"]`)?.remove();
  for (const inner of row.querySelectorAll('ol, ul')) inner.remove();
  return row.textContent ?? '';
}

function shows(text: string, wanted: string, what: string, where = PANEL): void {
  if (!text.includes(wanted)) unmet(what, `能看到「${wanted}」`, show(text), where);
}
function hides(text: string, unwanted: string, what: string, where = PANEL): void {
  if (text.includes(unwanted)) unmet(what, `不出现「${unwanted}」`, show(text), where);
}
const pageText = () => document.body.textContent ?? '';
const announced = () =>
  screen
    .queryAllByRole('status')
    .map((item) => item.textContent ?? '')
    .join('');

/** 每次补取都失败，等上 16 秒：一共取了几次，最后有没有放弃 */
function failedRefills(fail: () => void | Promise<void>): { times: number; lost: boolean } {
  let times = 0;
  let lost = false;
  function Probe() {
    lost = useRefill('run_travel:3', () => {
      times += 1;
      return fail();
    });
    return null;
  }
  vi.useFakeTimers();
  try {
    render(<Probe />);
    for (let second = 0; second < 16; second += 1) act(() => void vi.advanceTimersByTime(1000));
  } catch {
    // 异常漏到了外面：次数会停住，由调用处说明
  } finally {
    vi.useRealTimers();
    cleanup();
  }
  return { times, lost };
}

// ---- 要求 ----

requirement('没有起点时不显示耗时，进行中的耗时随时钟走，结束后固定', () => {
  const empty = buildTimeline(travel.id, []);
  check(empty.status, 'queued', '还没收到任何事件，读取任务状态', LOGIC);
  check(elapsed(empty, time(10000)), null, '还没收到任何事件，计算任务耗时', LOGIC);

  const early = buildTimeline('run_early', [event(1, 100, 'run.cancelled', {}, 'run_early')]);
  check(early.status, 'cancelled', '任务还没开始就被取消，读取任务状态', LOGIC);
  check(elapsed(early, time(5000)), null, '任务还没开始就被取消，没有起点可算', LOGIC);

  const run = buildTimeline(travel.id, seqs(1, 4));
  check(
    run.tools.map((item) => elapsed(item, time(800))),
    [250, 200],
    '收到第 1～4 条，任务开始后 800 ms 时两次调用的耗时',
    LOGIC,
  );
  const page = panel(run, time(800));
  const note = '收到第 1～4 条，save_note 还没有结果';
  shows(rowText('save_note', note), '200 ms', `${note}，任务开始后 800 ms`);
  page.advance(700);
  shows(rowText('save_note', note), '900 ms', `${note}，时钟又走了 700 ms`);
  shows(rowText('calculator', note), '250 ms', '计算器已经有结果，时钟走了 700 ms');

  const done = buildTimeline(travel.id, travel.events);
  check(elapsed(done, time(9000)), 3000, '任务结束 6 秒之后再看任务耗时', LOGIC);
});

requirement('不同任务的同编号事件和同标识工具互不污染', () => {
  const mixed = [...cancelled.events, ...seqs(1, 5)];
  const scene = '先收到另一个任务的事件，序号相同，也有一个 call_note';
  const first = buildTimeline(travel.id, mixed);
  check(first.runId, travel.id, scene, LOGIC);
  check(
    statuses(first),
    [
      ['call_calc', 'completed'],
      ['call_note', 'waiting_approval'],
    ],
    `${scene}，读取「${travel.title}」的工具`,
    LOGIC,
  );
  const second = buildTimeline(cancelled.id, mixed);
  check(second.status, 'cancelled', `${scene}，读取「${cancelled.title}」的状态`, LOGIC);
  check(second.tools.length, 1, `${scene}，读取「${cancelled.title}」的工具行数`, LOGIC);
});

requirement('乱序、重复和时钟回拨的事件都按序号解释，每次调用只有一行', () => {
  const ordered = [
    event(1, 0, 'run.started', {}),
    event(2, 300, 'tool.requested', { call_id: 'call_a', name: 'calculator', arguments: {} }),
    // 服务器校时，后发生的事件带着更早的时间
    event(3, 260, 'tool.completed', { call_id: 'call_a', result: { value: 1 } }),
    event(4, 280, 'tool.requested', { call_id: 'call_b', name: 'calculator', arguments: {} }),
    event(5, 700, 'tool.completed', { call_id: 'call_b', result: { value: 2 } }),
  ];
  const [start, , , request, result] = ordered;
  const mixed = [result!, ...ordered.toReversed(), start!, request!, request!];
  const run = buildTimeline(travel.id, mixed);
  const scene = '五条事件倒着到达，还有重复的；第 3 条的时间比第 2 条早 40 ms';
  check(
    statuses(run),
    [
      ['call_a', 'completed'],
      ['call_b', 'completed'],
    ],
    `${scene}，两次 calculator 各占一行，都有结果`,
    LOGIC,
  );
  check(run.lastSeq, 5, `${scene}，已应用的最后一个序号`, LOGIC);
  check(
    run.tools.map((item) => elapsed(item, time(9000))),
    [0, 420],
    `${scene}，两次调用的耗时（ms），时间倒退时算 0`,
    LOGIC,
  );

  const again = event(3, 280, 'tool.requested', { call_id: 'call_a', name: 'x', arguments: {} });
  const twice = buildTimeline(travel.id, [...ordered.slice(0, 2), again]);
  const repeated = '第 2、3 条请求的是同一个 call_id';
  check(twice.tools.length, 1, `${repeated}，工具行数`, LOGIC);
  check(
    twice.illegalEvents.map((item) => item.seq),
    [3],
    `${repeated}，没有采用的事件序号`,
    LOGIC,
  );
});

requirement('分批到达和一次到齐结果相同，没变的工具行沿用原来的对象', () => {
  const whole = buildTimeline(travel.id, travel.events);
  check(whole.lastSeq, 10, '一次收齐 10 条事件，已应用的最后一个序号', LOGIC);
  for (const size of [1, 2, 3, 7]) {
    // 每一批里倒着来，再带上一条已经收过的
    let log = emptyLog(travel.id);
    for (let at = 0; at < travel.events.length; at += size) {
      log = receive(log, [
        ...travel.events.slice(at, at + size).toReversed(),
        travel.events[Math.max(0, at - 1)]!,
      ]);
    }
    same(view(log), whole, `每次到 ${size} 条，和一次收齐的时间线对比`, LOGIC);
  }

  const [start] = cancelled.events;
  const ended = [
    start!,
    event(2, 200, 'run.cancelled', {}, cancelled.id),
    event(3, 300, 'run.completed', { output: '晚到的完成' }, cancelled.id),
    event(4, 400, 'run.failed', { error: { code: 'x', message: '晚到的失败' } }, cancelled.id),
  ];
  const [, , third, fourth] = ended;
  let late = emptyLog(cancelled.id);
  for (const batch of [ended.slice(0, 2), [fourth!], [third!], [fourth!]])
    late = receive(late, batch);
  same(
    view(late),
    buildTimeline(cancelled.id, ended),
    '第 2 条取消了任务，之后先到第 4 条、再到第 3 条，和一次收齐的时间线对比',
    LOGIC,
  );

  const before = receive(emptyLog(travel.id), seqs(1, 4));
  const snapshot = JSON.stringify(view(before));
  const after = receive(before, seqs(5, 5));
  check(
    view(after).tools[0] === view(before).tools[0],
    true,
    '第 5 条事件只和 save_note 有关，calculator 那一行还是原来的对象吗（用 === 比较）',
    LOGIC,
  );
  check(JSON.stringify(view(before)), snapshot, '收下新事件之后，再看原来那一份时间线', LOGIC);
});

requirement('确认阶段嵌在对应工具内且决定只结束确认阶段', () => {
  const pending = tool(buildTimeline(travel.id, seqs(1, 5)), 'call_note');
  const waiting = '收到 save_note 的确认请求';
  check(pending?.status, 'waiting_approval', `${waiting}，读取它的状态`, LOGIC);
  check(pending?.approvals.length, 1, `${waiting}，它下面的确认行数`, LOGIC);
  check(
    tool(buildTimeline(travel.id, seqs(1, 5)), 'call_calc')?.approvals.length,
    0,
    `${waiting}，calculator 下面的确认行数`,
    LOGIC,
  );
  const resolved = travel.events[5];
  if (resolved?.type !== 'tool.approval_resolved') throw new Error('样本缺少确认决定');

  const approved = buildTimeline(travel.id, seqs(1, 6));
  const note = tool(approved, 'call_note');
  const agreed = '用户同意了，还没收到工具结果';
  check(approved.status, 'running', `${agreed}，读取任务状态`, LOGIC);
  check(note?.status, 'approved', `${agreed}，读取 save_note 的状态`, LOGIC);
  check(note?.approvals[0]?.status, 'approved', `${agreed}，读取确认行的状态`, LOGIC);
  check(note && elapsed(note, time(3000)), 2400, `${agreed}，save_note 的耗时还在走`, LOGIC);
  check(
    note?.approvals[0] && elapsed(note.approvals[0], time(3000)),
    1500,
    `${agreed}，确认行的耗时停在做决定的时刻`,
    LOGIC,
  );

  const denial: AgentEvent = { ...resolved, data: { ...resolved.data, decision: 'reject' } };
  const denied = tool(buildTimeline(travel.id, [...seqs(1, 5), denial]), 'call_note');
  check(
    denied?.status,
    'rejected',
    '用户拒绝了，还没收到 tool.failed，读取 save_note 的状态',
    LOGIC,
  );
  check(denied?.approvals[0]?.status, 'rejected', '用户拒绝了，读取确认行的状态', LOGIC);

  const other = { call_id: 'call_other', name: 'save_note', arguments: {} };
  const half = buildTimeline(travel.id, [
    ...seqs(1, 5),
    event(6, 800, 'tool.requested', other),
    event(7, 850, 'tool.approval_required', other),
    { ...resolved, seq: 8 },
  ]);
  check(
    [half.status, tool(half, 'call_note')?.status, tool(half, 'call_other')?.status],
    ['waiting_approval', 'approved', 'waiting_approval'],
    '两个工具都在等确认，只同意了第一个：任务和两个工具的状态',
    LOGIC,
  );
});

requirement('缺少事件时不推断结果，补齐之前显示状态未知', () => {
  const noResult = buildTimeline(travel.id, without(3));
  const scene = '第 3 条（计算器的结果）没收到，第 4～10 条都到了';
  check(
    statuses(noResult),
    [['call_calc', 'unknown']],
    `${scene}。计算器其实已经成功，不能说它执行中、中断或完成`,
    LOGIC,
  );
  check(noResult.status, 'unknown', `${scene}，读取任务状态`, LOGIC);
  check(noResult.gap, { from: 3, to: 3 }, `${scene}，缺的序号范围`, LOGIC);
  check(noResult.lastSeq, 2, `${scene}，重连时要带的序号`, LOGIC);
  check(
    noResult.tools[0] && elapsed(noResult.tools[0], time(9000)),
    null,
    `${scene}，计算器的耗时说不准`,
    LOGIC,
  );

  const noDecision = buildTimeline(travel.id, without(6));
  check(
    [tool(noDecision, 'call_calc')?.status, tool(noDecision, 'call_note')?.approvals[0]?.status],
    ['completed', 'unknown'],
    '第 6 条（用户的决定）没收到：有结果的计算器保留结果，确认行说不准',
    LOGIC,
  );

  const log = receive(emptyLog(travel.id), without(3, 4));
  check(view(log).gap, { from: 3, to: 4 }, '缺第 3、4 两条，缺的序号范围', LOGIC);
  same(
    view(receive(log, seqs(3, 4))),
    buildTimeline(travel.id, travel.events),
    '缺的两条补到了，和从来没有缺过的时间线对比',
    LOGIC,
  );

  const many = longRun('run_many', 2500);
  let stuck = receive(emptyLog('run_many'), many.slice(0, 2));
  for (let at = 3; at < many.length; at += 500) stuck = receive(stuck, many.slice(at, at + 500));
  if (stuck.pending.size > 2500) {
    unmet(
      '第 3 条没收到，后面又来了近 5000 条，读取 pending 里存了多少条',
      '有上限，不超过 2500 条',
      `${stuck.pending.size} 条`,
      LOGIC,
    );
  }
  check(view(stuck).gap, { from: 3, to: 3 }, '丢掉一部分之后，缺的序号范围', LOGIC);
  same(
    view(receive(stuck, many.slice(2))),
    buildTimeline('run_many', many),
    '从 lastSeq 之后全部重发，和从来没有缺过的时间线对比',
    LOGIC,
  );

  const odd = buildTimeline(travel.id, [
    ...seqs(1, 2),
    event(3, 500, 'run.completed', { output: '好了' }),
  ]);
  check(
    [odd.status, odd.tools[0]?.status],
    ['completed', 'unknown'],
    '记录没有缺口，任务完成了，计算器却始终没有结果：任务状态和计算器状态',
    LOGIC,
  );
});

requirement('任务结束后到达的事件不改结论，只留下记录', () => {
  const late = [
    event(
      5,
      1300,
      'tool.approval_resolved',
      {
        call_id: 'call_note',
        decision: 'approve',
        arguments: {},
      },
      cancelled.id,
    ),
    event(6, 1500, 'run.completed', { output: '晚到的完成' }, cancelled.id),
  ];
  const run = buildTimeline(cancelled.id, [...cancelled.events, ...late]);
  const scene = '任务在第 4 条被取消，之后又收到同意和完成';
  check(run.status, 'cancelled', `${scene}，读取任务状态`, LOGIC);
  check(run.output, null, `${scene}，读取任务输出`, LOGIC);
  check(elapsed(run, time(9000)), 900, `${scene}，任务耗时（ms）`, LOGIC);
  const ignored = (events: RunTimeline) =>
    events.illegalEvents.filter((item) => item.seq > 4).map((item) => [item.seq, item.type]);
  check(
    ignored(run),
    [
      [5, 'tool.approval_resolved'],
      [6, 'run.completed'],
    ],
    `${scene}，没有采用的事件要记下来`,
    LOGIC,
  );
  const again = view(
    receive(receive(emptyLog(cancelled.id), [...cancelled.events, ...late]), late),
  );
  check(ignored(again).length, 2, '晚到的两条又补发了一遍，记录条数', LOGIC);

  const doubled = buildTimeline(travel.id, [
    ...seqs(1, 3),
    event(4, 500, 'tool.completed', { call_id: 'call_calc', result: { value: 0 } }),
    event(5, 600, 'message.delta', { message_id: 'msg', delta: '好' }),
  ]);
  const second = '计算器已经完成，又来了一条结果不同的完成';
  check(tool(doubled, 'call_calc')?.result, { value: 1300 }, `${second}，计算器的结果`, LOGIC);
  check(
    doubled.illegalEvents.map((item) => item.seq),
    [4],
    `${second}，没有采用的事件序号`,
    LOGIC,
  );
  check(doubled.lastSeq, 5, `${second}，后面的事件照常应用，已应用的最后一个序号`, LOGIC);
});

requirement('任务失败或取消时，没有结果的工具标记已中断，没有决定的确认标记已失效', () => {
  const run = buildTimeline(cancelled.id, cancelled.events);
  const scene = 'save_note 正在等确认，任务被取消';
  const note = run.tools[0];
  check(note?.status, 'interrupted', `${scene}，读取 save_note 的状态`, LOGIC);
  check(note && elapsed(note, time(9000)), 700, `${scene}，save_note 的耗时停在取消时刻`, LOGIC);
  check(note?.approvals[0]?.status, 'invalidated', `${scene}，读取确认行的状态`, LOGIC);
  check(
    note?.approvals[0] && elapsed(note.approvals[0], time(9000)),
    550,
    `${scene}，确认行的耗时停在取消时刻`,
    LOGIC,
  );
  const timeout = buildTimeline(failed.id, failed.events);
  check(
    [timeout.status, timeout.tools[0]?.status],
    ['failed', 'failed'],
    '工具先超时失败，任务随后失败：任务和工具各自的状态',
    LOGIC,
  );
});

requirement('页面显示的状态、缺口提示和播报与事件一致', () => {
  const page = panel(buildTimeline(travel.id, seqs(1, 4)), time(700));
  const quiet = announced();
  const live = '[aria-live]:not([aria-live=off]), [role=status], [role=log], [role=alert]';
  check(
    button('save_note', '打开时间线').closest(live) !== null,
    false,
    '工具行在实时播报区里吗？放进去的话，每条事件都会被读一遍',
    PANEL,
  );
  page.update(buildTimeline(travel.id, seqs(1, 5)));
  const asking = 'save_note 开始等用户确认';
  shows(announced(), 'save_note', `${asking}，role="status" 的区域要说出要确认什么`);
  shows(announced(), '等待确认', `${asking}，role="status" 的区域要说出要做什么`);
  hides(quiet, 'save_note', '只是请求了工具，还不需要用户处理，不要播报');
  shows(
    screen.queryByRole('list', { name: '确认记录' })?.textContent ?? '',
    '等待确认',
    `${asking}，名为「确认记录」的列表`,
  );

  const resolved = travel.events[5];
  if (resolved?.type !== 'tool.approval_resolved') throw new Error('样本缺少确认决定');
  const denial: AgentEvent = { ...resolved, data: { ...resolved.data, decision: 'reject' } };
  const refusal = event(7, 2300, 'tool.failed', {
    call_id: 'call_note',
    error: { code: 'tool_rejected', message: '用户拒绝了这次调用' },
  });
  page.update(buildTimeline(travel.id, [...seqs(1, 5), denial, refusal]));
  const approvals = screen.queryByRole('list', { name: '确认记录' })?.textContent ?? '';
  shows(approvals, '已拒绝', '用户拒绝了，名为「确认记录」的列表');
  hides(approvals, '已同意', '用户拒绝了，名为「确认记录」的列表');
  shows(rowText('save_note', '用户拒绝了'), '已拒绝', '用户拒绝了，save_note 那一行');

  page.update(buildTimeline(travel.id, without(3)));
  const missing = '第 3 条没收到';
  shows(rowText('calculator', missing), '状态未知', `${missing}，calculator 那一行`, GLUE);
  if (!/第\s*3\s*条/.test(pageText())) {
    unmet(`${missing}，页面要说清缺了哪一条`, '能看到「第 3 条」', '页面没有提到它', PANEL);
  }
  hides(announced(), '无法还原', `${missing}，还在补取，role="status" 的区域`);
  let reloads = 0;
  page.update(buildTimeline(travel.id, without(3)), { lost: true, onReload: () => (reloads += 1) });
  const lost = '第 3 条补取了几次都没有（lost 是 true）';
  shows(announced(), '无法还原', `${lost}，role="status" 的区域`);
  act(() => button(/重新载入/, lost).click());
  check(reloads, 1, `${lost}，点「重新载入」，调用 onReload 的次数`, PANEL);

  const child = buildTimeline(cancelled.id, [cancelled.events[0]!, cancelled.events[2]!]);
  const childRuns = { call_calc: child };
  page.update(buildTimeline(travel.id, seqs(1, 5)), { childRuns });
  const inner = '任务自己不缺，calculator 的子任务缺第 2 条';
  if (!/第\s*2\s*条/.test(pageText())) {
    unmet(`${inner}，页面要说清缺了哪一条`, '能看到「第 2 条」', '页面没有提到它', PANEL);
  }
  page.update(buildTimeline(travel.id, seqs(1, 5)), {
    childRuns,
    lost: true,
    onReload: () => (reloads += 1),
  });
  shows(announced(), '无法还原', `${inner}，补取了几次都没有，role="status" 的区域`);
  act(() => button(/重新载入/, `${inner}，补取了几次都没有`).click());
  check(reloads, 2, `${inner}，点「重新载入」，调用 onReload 的次数`, PANEL);

  page.update(
    buildTimeline(cancelled.id, [
      ...cancelled.events,
      event(5, 1500, 'run.completed', { output: '晚到的完成' }, cancelled.id),
    ]),
  );
  const late = '任务取消之后又收到一条 run.completed';
  shows(rowText('save_note', late), '已中断', `${late}，save_note 那一行`, GLUE);
  shows(announced(), '已取消', `${late}，role="status" 的区域`, GLUE);
  shows(pageText(), 'run.completed', `${late}，页面要列出没有采用的事件`, PANEL);
  hides(pageText(), '晚到的完成', `${late}，页面不能采用它的输出`, GLUE);
  cleanup();

  const offline = () => new TypeError('Failed to fetch');
  const thrown = failedRefills(() => {
    throw offline();
  });
  const rejected = failedRefills(() => Promise.reject(offline()));
  const where = 'src/useRefill.ts';
  const given = { times: 3, lost: true };
  check(thrown, given, '每次补取都直接抛出异常，16 秒后：取了几次，有没有放弃', where);
  check(rejected, given, '每次补取返回的 Promise 都失败，16 秒后：取了几次，有没有放弃', where);
});

function controlled(control: HTMLElement, scene: string): HTMLElement {
  const id = control.getAttribute('aria-controls');
  const region = id ? document.getElementById(id) : null;
  if (!region) {
    unmet(
      `${scene}，按 aria-controls 找它控制的内容`,
      '页面上有这个 id 的元素',
      `aria-controls 是 ${show(id ?? undefined)}，没有对应的元素`,
      PANEL,
    );
  }
  return region;
}

requirement('键盘可独立折叠各层且接收事件和切换任务不串状态', async () => {
  const user = userEvent.setup();
  render(<App />);
  const expanded = (name: string, scene: string) =>
    button(name, scene).getAttribute('aria-expanded');

  const initial = '打开默认任务';
  const note = button('save_note', initial);
  const inTask = within(controlled(button('任务执行', initial), initial));
  check(
    inTask.queryByRole('button', { name: 'save_note' }) === note,
    true,
    '「任务执行」控制的内容里有 save_note 吗',
    PANEL,
  );
  const inNote = within(controlled(note, initial));
  check(
    inNote.queryByRole('list', { name: '确认记录' }) !== null,
    true,
    'save_note 控制的内容里有「确认记录」吗',
    PANEL,
  );

  note.focus();
  await user.keyboard('{Enter}');
  const folded = '焦点在 save_note 上按 Enter';
  check(expanded('save_note', folded), 'false', `${folded}，读取 aria-expanded`, PANEL);
  check(
    screen.queryByRole('list', { name: '确认记录' }) !== null,
    false,
    `${folded}，还能访问「确认记录」吗`,
    PANEL,
  );

  await user.click(button('从头补发一遍', '折叠之后补发事件', 'src/App.tsx'));
  await user.click(button('收下一条事件', '折叠之后继续收事件', 'src/App.tsx'));
  check(
    expanded('save_note', '收到新事件'),
    'false',
    '折叠 save_note 之后又收到事件，它应当保持折叠',
    PANEL,
  );

  await user.click(button('任务执行', '折叠整个任务'));
  check(
    screen.queryByRole('button', { name: 'save_note' }) !== null,
    false,
    '折叠「任务执行」之后，还能访问 save_note 吗',
    PANEL,
  );
  await user.click(button('任务执行', '重新展开任务'));
  check(
    expanded('save_note', '重新展开任务'),
    'false',
    '重新展开「任务执行」，save_note 应当记得自己是折叠的',
    PANEL,
  );

  await user.click(button(/取消住宿核对/, '切换任务', 'src/App.tsx'));
  check(
    expanded('save_note', '切换任务'),
    'true',
    '切到另一个任务，那里也有一个 save_note，应当按默认展开',
    PANEL,
  );
});

requirement('上千次调用只渲染最近一段，离开底部后不再跟随新记录', async () => {
  // 和浏览器同样的先后：先执行微任务（MutationObserver 的回调在这时执行），
  // 再派发 scroll，最后通知尺寸变化
  const settle = async () => {
    for (let round = 0; round < 10; round += 1) {
      let again = false;
      await act(async () => {});
      act(() => {
        again = layout.flush();
      });
      act(() => {
        again = layout.notifyResize() || again;
      });
      if (!again) return;
    }
  };
  const events = longRun('run_many', 1010);
  let log = receive(emptyLog('run_many'), events.slice(0, 1 + 2 * 1000));
  const page = panel(view(log));
  await settle();
  // 数一数每一行读了几次参数：没有重新渲染的行不会读
  let reads = 0;
  for (const item of view(log).tools) {
    const value = item.arguments;
    const get = () => ((reads += 1), value);
    Object.defineProperty(item, 'arguments', { configurable: true, enumerable: true, get });
  }
  const add = async (count: number) => {
    log = receive(log, events.slice(log.run.lastSeq, log.run.lastSeq + 2 * count));
    const run = view(log);
    reads = 0;
    page.update(run);
    await settle();
  };
  const box = screen.queryByRole('region', { name: '执行记录' });
  if (!box) unmet('打开 1000 次调用的任务', '有名为「执行记录」的区域', '没有找到', PANEL);
  const rows = () => within(box).queryAllByRole('button', { name: 'calculator' });
  const end = () => box.scrollHeight - box.clientHeight;

  const opened = '打开已有 1000 次调用的任务';
  if (rows().length > 300 || rows().length === 0) {
    unmet(opened, '只渲染最近的一段（不超过 300 行）', `渲染了 ${rows().length} 行`, TAIL);
  }
  shows(box.textContent ?? '', '650 * 999', `${opened}，最新一次调用应当在页面上`, TAIL);
  check(box.scrollTop, end(), `${opened}，应当停在最新的记录（滚动位置）`, TAIL);
  await add(3);
  check(box.scrollTop, end(), '停在底部时又来了 3 次调用，应当跟着滚到底（滚动位置）', TAIL);
  if (reads > 0) {
    unmet(
      '又来了 3 次调用，原有的行都没有变',
      '原有的行不重新渲染',
      `原有的行又读了 ${reads} 次参数`,
      PANEL,
    );
  }
  act(() => button('任务执行', '折叠整个任务').click());
  await settle();
  act(() => button('任务执行', '重新展开任务').click());
  await settle();
  check(box.scrollTop, end(), '跟随时折起任务再展开，应当仍停在最新的记录（滚动位置）', TAIL);

  box.scrollTop -= 500;
  await settle();
  const top = box.scrollTop;
  const first = rows()[0]?.closest('li')?.textContent;
  await add(5);
  const away = '用户往上滚了 500 像素，又来了 5 次调用';
  check(box.scrollTop, top, `${away}，滚动位置不能动`, TAIL);
  check(rows()[0]?.closest('li')?.textContent, first, `${away}，顶上那一行不能被裁掉`, TAIL);
  const back = button(/5 条新记录/, away, TAIL);

  const before = rows().length;
  act(() => button(/更早/, '想看更早的记录', TAIL).click());
  await settle();
  const added = rows().length - before;
  check(added > 0, true, '点「显示更早的记录」，上方多出一段了吗', TAIL);
  check(
    box.scrollTop,
    top + added * 40,
    `上方多出 ${added} 行，正在看的那一行应当留在原地（滚动位置）`,
    TAIL,
  );

  back.focus();
  act(() => back.click());
  await settle();
  check(box.scrollTop, end(), '点「条新记录」按钮，应当回到最新的记录（滚动位置）', TAIL);
  check(
    screen.queryByRole('button', { name: /条新记录/ }) !== null,
    false,
    '回到底部之后，还有新记录的提示吗',
    TAIL,
  );
  check(
    document.activeElement === document.body,
    false,
    '点过的按钮消失了，焦点掉到页面上（body）了吗',
    TAIL,
  );
});
