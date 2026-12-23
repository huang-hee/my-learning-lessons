import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type { AgentEvent } from '../solution/src/events.ts';
import type * as JumpModule from '../solution/src/jump.ts';
import type * as EntriesModule from '../solution/src/normalizeReplay.ts';
import type * as FrameModule from '../solution/src/projectReplay.ts';
import { recordings } from '../solution/src/recordings.ts';
import type { ReplayEntry } from '../solution/src/replay.ts';
import { buildTimeline } from '../solution/src/timeline.ts';
import { check, requirement as judge, unmet } from './support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = (file: string): Promise<unknown> => import(join(target, 'src', file));
const { App } = (await load('App.tsx')) as typeof AppModule;
const { normalizeReplay, realOffset } = (await load('normalizeReplay.ts')) as typeof EntriesModule;
const { append, emptyReplay, frameAt } = (await load('projectReplay.ts')) as typeof FrameModule;
const { jump } = (await load('jump.ts')) as typeof JumpModule;

const ENTRIES = 'src/normalizeReplay.ts';
const FRAME = 'src/projectReplay.ts';
const JUMP = 'src/jump.ts';
const BAR = 'src/TimeBar.tsx';
const PLAYER = 'src/playback.ts';

const requirement = (name: string, run: () => void) => judge(name, target, run);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Body = {
  [Type in AgentEvent['type']]: Pick<Extract<AgentEvent, { type: Type }>, 'type' | 'data'>;
}[AgentEvent['type']];

function event(seq: number, ms: number, body?: Body, runId = 'run_check'): AgentEvent {
  return {
    ...(body ?? { type: 'message.delta', data: { message_id: 'msg_check', delta: String(seq) } }),
    seq,
    run_id: runId,
    at: new Date(Date.UTC(2026, 1, 1) + ms).toISOString(),
  };
}

const NOTE = { title: '差旅政策' };
const started = { type: 'run.started', data: {} } as const;
const requested = (id: string): Body => ({
  type: 'tool.requested',
  data: { call_id: id, name: 'save_note', arguments: NOTE },
});
const asked = (id: string): Body => ({
  type: 'tool.approval_required',
  data: { call_id: id, name: 'save_note', arguments: NOTE },
});
const decided = (id: string, decision: 'approve' | 'reject'): Body => ({
  type: 'tool.approval_resolved',
  data: { call_id: id, decision, arguments: NOTE },
});

const replayOf = (events: readonly AgentEvent[], runId = 'run_check') =>
  append(emptyReplay(runId), events);
/** 应用完最后一条事件时的状态 */
const finalState = (events: readonly AgentEvent[], runId?: string) => {
  const replay = replayOf(events, runId);
  return frameAt(replay, replay.durationMs);
};

// region fake-clock
function openWithFakeClock() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

function wait(ms: number) {
  void act(() => {
    vi.advanceTimersByTime(ms);
  });
}
// endregion fake-clock

function press(name: string | RegExp, where = 'src/App.tsx') {
  const button = screen.queryAllByRole('button', { name })[0];
  if (!button) {
    const shown = name instanceof RegExp ? name.source : name;
    unmet(`这时应该出现「${shown}」按钮`, '页面上有这个按钮', '没有找到', where);
  }
  fireEvent.click(button);
}

const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: '回放位置' });
const seek = (ms: number) => fireEvent.change(slider(), { target: { value: String(ms) } });
const position = () => Number(slider().value);
const status = () => screen.getByRole('status', { name: '任务状态' }).textContent;
const clock = () => screen.getByLabelText('游标时间').textContent;
const rows = () =>
  within(screen.getByRole('region', { name: '事件时间线' })).queryAllByRole('listitem');

/** jsdom 不实现时间条的按键。没有被拦下的按键，照浏览器的规则走：按 step 走，翻页走十分之一 */
function key(name: string) {
  const bar = slider();
  bar.focus();
  if (!fireEvent.keyDown(bar, { key: name })) return;
  const [min, max, step] = [Number(bar.min), Number(bar.max), Number(bar.step) || 1];
  const page = Math.max(step, Math.round((max - min) / 10 / step) * step);
  const moves: Record<string, number> = {
    ArrowRight: step,
    ArrowUp: step,
    ArrowLeft: -step,
    ArrowDown: -step,
    PageUp: page,
    PageDown: -page,
    Home: -Infinity,
    End: Infinity,
  };
  const move = moves[name];
  if (move === undefined) return;
  const last = min + Math.floor((max - min) / step) * step;
  const value = Math.min(last, Math.max(min, Number(bar.value) + move));
  if (value !== Number(bar.value)) fireEvent.change(bar, { target: { value: String(value) } });
}

requirement('只读取选中任务并按序号去重排序，时间戳回跳时游标时间单调', () => {
  const packet = event(3, 500);
  const copy = {
    ...packet,
    data: { message_id: 'msg_check', delta: '重复包里不同的字' },
  } as AgentEvent;
  const source = Object.freeze([
    packet,
    event(3, 100, undefined, 'run_other'),
    event(1, 0),
    copy,
    event(2, 400),
  ]);
  const entries = normalizeReplay(source, 'run_check');
  check(
    entries.map((entry) => `${entry.event.run_id} ${entry.event.seq}`),
    ['run_check 1', 'run_check 2', 'run_check 3'],
    '事件乱序到达，有重复的第 3 条，还混着另一个任务的第 3 条，读取整理后的事件',
    ENTRIES,
  );
  const third = entries[2]?.event;
  check(
    third?.type === 'message.delta' ? third.data.delta : undefined,
    '3',
    '同一个序号收到两份内容不同的事件，应保留先到的一份',
    ENTRIES,
  );
  check(normalizeReplay(source, 'run_missing'), [], '日志里没有要看的任务', ENTRIES);

  const jumped = normalizeReplay(
    [event(2, 600), event(3, 500), event(1, 100), event(4, 700)],
    'run_check',
  );
  check(
    jumped.map((entry) => [entry.event.seq, entry.offsetMs]),
    [
      [1, 0],
      [2, 500],
      [3, 500],
      [4, 600],
    ],
    '第 3 条的时间比第 2 条早 100 ms，读取各条的序号和 offsetMs',
    ENTRIES,
  );
});

requirement('长时间的等待压缩播放，显示的仍是录制时的时间', () => {
  const waited = recordings.find((item) => item.id === 'run_overnight')!;
  const entries = normalizeReplay(waited.events, waited.id);
  check(
    entries.map((entry) => entry.playMs),
    [0, 800, 1000, 4000, 4450, 5050],
    '第 3 条和第 4 条之间等了 2 小时，最多只播 3 秒，读取各条的 playMs',
    ENTRIES,
  );
  const HOUR = 3_600_000;
  check(
    [500, 1000, 2500, 4000, 5050].map((playMs) => realOffset(entries, playMs)),
    [500, 1000, 1000 + HOUR, 1000 + 2 * HOUR, 2050 + 2 * HOUR],
    '播放条在 500、1000、2500（压缩段的正中）、4000、5050 时，对应的真实时间',
    ENTRIES,
  );
  check(realOffset([], 0), 0, '还没有事件时的真实时间', ENTRIES);
  render(<App />);
  press(/等了两小时才确认/);
  seek(5050);
  check(clock(), '2:00:02.0', '拖到末尾，页面显示的游标时间', ENTRIES);
});

requirement('游标恰好到达事件时才显示该事件的内容', () => {
  const small = replayOf([
    event(1, 0, started),
    event(2, 0),
    event(3, 500),
    event(4, 500),
    event(5, 900),
  ]);
  const text = (ms: number) => frameAt(small, ms).messages.get('msg_check');
  const before = frameAt(small, 499);
  check(text(499), '2', '第 3、4 条都在 500 ms，游标停在 499 ms 时的回复', FRAME);
  check(text(500), '234', '游标到 500 ms，两条同时出现', FRAME);
  check(frameAt(small, 500).count, 4, '游标到 500 ms，已发生的事件条数', FRAME);
  check(
    before.messages.get('msg_check'),
    '2',
    '算过 500 ms 之后，再看先前拿到的 499 ms 的状态',
    FRAME,
  );

  const travel = replayOf(recordings[0].events, recordings[0].id);
  const note = (ms: number) => frameAt(travel, ms).run.tools[0];
  check(note(7499)?.result, null, '工具结果在 7500 ms，游标停在 7499 ms 时的结果', FRAME);
  check(note(7500)?.result, { note_id: 'note_travel_v2' }, '游标到 7500 ms 时的结果', FRAME);
  check(frameAt(travel, 7500).run.status, 'running', '工具完成这一刻任务的状态', FRAME);
  check(
    frameAt(travel, 8999).messages.get('msg_travel'),
    '经核对，',
    '8999 ms 时的末轮回复',
    FRAME,
  );
  check(
    frameAt(travel, 9000).messages.get('msg_travel'),
    '经核对，住宿上限为每晚 650 元（差旅制度第 2 版）。核对笔记已保存。',
    '9000 ms 时的末轮回复：拼好的片段换成完整文本',
    FRAME,
  );
});

requirement('回退恢复当时的快照且保持只读，任务结束后的事件不改写状态', () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('回放不应联网'));
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {});
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
  render(<App />);
  const title = () => {
    const shown = screen.queryAllByLabelText('当时的工具参数')[0]?.textContent;
    return shown ? (JSON.parse(shown) as { title?: string }).title : undefined;
  };
  seek(9500);
  check(status(), '已完成', '拖到末尾，任务状态', FRAME);
  check(title(), '差旅政策 · 住宿', '拖到末尾，工具参数里的标题', FRAME);
  seek(3500);
  check(status(), '等待确认', '拖回 3500 ms，任务状态', FRAME);
  check(title(), '差旅政策', '拖回 3500 ms，确认前的标题', FRAME);
  check(
    screen.queryByLabelText('当时的工具结果') !== null,
    false,
    '拖回 3500 ms，还显示工具结果吗',
    FRAME,
  );
  check(
    screen.queryByText(/核对笔记已保存/) !== null,
    false,
    '拖回 3500 ms，还显示最终回复吗',
    FRAME,
  );
  seek(6099);
  check(title(), '差旅政策', '确认在 6100 ms，游标停在 6099 ms 时的标题', FRAME);
  seek(6100);
  check(title(), '差旅政策 · 住宿', '游标到 6100 ms 时的标题', FRAME);
  seek(9500);
  check(status(), '已完成', '再次拖到末尾，任务状态', FRAME);
  check(
    [fetch, send, setItem].map((spy) => spy.mock.calls.length),
    [0, 0, 0],
    '来回经过保存笔记的步骤，发出的 fetch、XMLHttpRequest 和本地写入次数',
    FRAME,
  );

  cleanup();
  const cancelled = recordings[1];
  const end = finalState(cancelled!.events, cancelled!.id);
  check(end.run.status, 'cancelled', '任务取消之后又收到 run.completed，任务状态', FRAME);
  check(end.count, 4, '日志里仍然算上这条事件，已发生的条数', FRAME);
  check(
    end.run.illegalEvents.map((item) => item.seq),
    [4],
    '没有采用的事件序号',
    FRAME,
  );
  const late = finalState([
    event(1, 0, started),
    event(2, 100),
    event(3, 200, { type: 'run.cancelled', data: {} }),
    event(4, 300),
  ]);
  check(late.messages.get('msg_check'), '2', '任务取消之后又收到一段回复，页面上的回复', FRAME);

  const two = [
    event(1, 0, started),
    event(2, 100, requested('call_a')),
    event(3, 200, requested('call_b')),
    event(4, 300, asked('call_a')),
    event(5, 400, asked('call_b')),
    event(6, 500, decided('call_a', 'reject')),
    event(7, 600, decided('call_b', 'approve')),
  ];
  const half = finalState(two.slice(0, 6));
  check(half.run.status, 'waiting_approval', '两个工具都在等确认，只决定了一个，任务状态', FRAME);
  check(
    half.run.tools.map((tool) => tool.status),
    ['rejected', 'waiting_approval'],
    '这时两个工具的状态',
    FRAME,
  );
  check(finalState(two).run.status, 'running', '两个都决定了，任务状态', FRAME);

  render(<App />);
  press(/复查差旅制度/);
  seek(2640);
  check(status(), '已取消', '取消之后又收到完成，拖到末尾，页面上的任务状态', FRAME);
});

requirement('录制缺事件时，从缺口起显示状态未知', () => {
  const lost = recordings.find((item) => item.id === 'run_lost')!;
  const replay = replayOf(lost.events, lost.id);
  check(frameAt(replay, 900).run.status, 'running', '缺第 4 条，游标还没走到缺口，任务状态', FRAME);
  const end = frameAt(replay, replay.durationMs);
  check(
    [end.run.status, ...end.run.tools.map((tool) => tool.status)],
    ['unknown', 'unknown'],
    '缺第 4 条（计算器的结果），拖到末尾，任务和计算器的状态',
    FRAME,
  );
  check(end.run.gap, { from: 4, to: 4 }, '缺口的范围', FRAME);
  check(
    end.messages.has('msg_lost_end'),
    false,
    '缺口后面的回复，会当成已经确认的内容显示吗',
    FRAME,
  );
  render(<App />);
  press(/核算三晚住宿/);
  seek(2000);
  check(status(), '状态未知', '拖到末尾，页面上的任务状态', FRAME);
});

/** 一个任务调用 steps 次计算器。读过 type 的事件记进 touched */
function longRun(steps: number, touched: Set<number>): AgentEvent[] {
  const bodies: Body[] = [started];
  for (let index = 0; index < steps; index += 1) {
    const id = `call_${index}`;
    bodies.push(requested(id));
    bodies.push({ type: 'tool.completed', data: { call_id: id, result: { value: index } } });
  }
  return bodies.map((body, index) => {
    const item = event(index + 1, index * 50, body);
    const { type } = item;
    return Object.defineProperty(item, 'type', {
      enumerable: true,
      get() {
        touched.add(item.seq);
        return type;
      },
    });
  });
}

requirement('拖动长录制时从检查点继续算，结果与从头投影一致', () => {
  const touched = new Set<number>();
  const events = longRun(1000, touched);
  const replay = replayOf(events);
  // 第一次拖动不计：把检查点留到第一次用时再算，也是对的
  frameAt(replay, replay.durationMs);
  for (const [name, count] of [
    ['四分之三处', 1501],
    ['正中', 1000],
    ['靠近末尾处', 1990],
  ] as const) {
    touched.clear();
    const frame = frameAt(replay, (count - 1) * 50);
    const cost = touched.size;
    if (cost > 500) {
      unmet(
        `录制有 2001 条事件，拖到${name}`,
        '重新应用的事件不超过 500 条',
        `重新应用了 ${cost} 条`,
        FRAME,
      );
    }
    check(frame.count, count, `拖到${name}，已发生的条数`, FRAME);
    const same =
      JSON.stringify(frame.run) ===
      JSON.stringify(buildTimeline('run_check', events.slice(0, count)));
    check(same, true, `拖到${name}，状态和从第 1 条开始投影的相同吗`, FRAME);
  }

  // 先缺第 120 条，后面的都收到了，再补上它
  const some = events.slice(0, 401);
  const holed = replayOf(some.filter((item) => item.seq !== 120));
  const filled = append(holed, [some[119]!]);
  check(
    frameAt(holed, holed.durationMs).run.gap,
    { from: 120, to: 120 },
    '缺第 120 条，拖到末尾，缺口的范围',
    FRAME,
  );
  const end = frameAt(filled, filled.durationMs).run;
  check(
    [end.gap, end.lastSeq],
    [null, 401],
    '第 120 条补到之后，末尾的缺口和已应用的最后序号',
    FRAME,
  );
  const batches = [some.slice(0, 77), some.slice(77, 130), some.slice(130)].reduce(
    (current, batch) => append(current, batch),
    emptyReplay('run_check'),
  );
  check(
    JSON.stringify(frameAt(batches, 300 * 50).run),
    JSON.stringify(buildTimeline('run_check', some.slice(0, 301))),
    '401 条事件分三批收到，拖到第 301 条，和从头投影比较',
    FRAME,
  );
});

requirement('前后跳转落在严格相邻的事件时间', () => {
  const entries: ReplayEntry[] = [0, 300, 300, 700].map((ms, index) => ({
    event: event(index + 1, ms),
    offsetMs: ms,
    playMs: ms,
  }));
  check(jump(entries, 300, 'next'), 700, '从 300 ms 的两条同刻事件跳到下一事件', JUMP);
  check(jump(entries, 300, 'previous'), 0, '从 300 ms 的两条同刻事件跳到上一事件', JUMP);
  check(jump(entries, 0, 'previous'), 0, '在开头跳到上一事件', JUMP);
  check(jump(entries, 700, 'next'), 700, '在末尾跳到下一事件', JUMP);
  render(<App />);
  seek(1700);
  press('下一事件');
  check(position(), 2400, '从两条事件之间的 1700 ms 往后跳', JUMP);
  press('上一事件');
  check(position(), 1100, '再往回跳', JUMP);
});

requirement('键盘移动时间条，每按一次都看得出变化，首尾都能到达', () => {
  render(<App />);
  press(/复查差旅制度/);
  const spoken = () => slider().getAttribute('aria-valuetext') ?? '';
  const shown = clock();
  const heard = spoken();
  key('ArrowRight');
  const oneStep = position();
  if (clock() === shown) {
    unmet(
      '焦点在时间条上，从开头按一次右方向键',
      '显示的游标时间往后走',
      `仍是 ${shown}，位置 ${oneStep} ms`,
      BAR,
    );
  }
  check(spoken() === heard, false, '按一次右方向键，读屏读的 aria-valuetext 还和原来一样吗', BAR);
  if (/^[\d.\s]*(ms|毫秒)?$/.test(spoken())) {
    unmet('读屏读的 aria-valuetext', '写成人能听懂的时间', `只有一个数字「${spoken()}」`, BAR);
  }
  key('ArrowLeft');
  check(position(), 0, '再按一次左方向键，回到开头', BAR);
  key('PageUp');
  if (position() <= oneStep) {
    unmet('从开头按一次 PageUp', `比右方向键的 ${oneStep} ms 走得远`, `走到 ${position()} ms`, BAR);
  }
  key('PageDown');
  check(position(), 0, '再按一次 PageDown，回到开头', BAR);
  key('End');
  check(rows().length, 4, '按 End 到末尾，最后一条事件在 2640 ms，事件时间线的条数', BAR);
  key('Home');
  check(position(), 0, '按 Home 回到开头', BAR);
  check(fireEvent.keyDown(slider(), { key: 'Tab' }), true, '按 Tab 能离开时间条吗', BAR);
  for (const held of ['ctrlKey', 'metaKey', 'altKey']) {
    check(
      fireEvent.keyDown(slider(), { key: 'ArrowRight', [held]: true }),
      true,
      `${held} 加右方向键是浏览器或系统的快捷键，留给它们处理了吗`,
      BAR,
    );
    check(position(), 0, `按 ${held} 加右方向键之后的位置`, BAR);
  }

  let presses = 0;
  while (rows().length < 4 && presses < 100) {
    key('ArrowRight');
    presses += 1;
  }
  if (rows().length < 4) {
    unmet(
      '录制长 2.6 秒，一直按右方向键',
      '100 次以内走到最后一条事件',
      `按了 ${presses} 次，停在 ${position()} ms`,
      BAR,
    );
  }
});

requirement('播放、暂停和倍速按实际经过的时间推进，在末尾停住', () => {
  openWithFakeClock();
  press('播放', PLAYER);
  wait(1175);
  press('暂停', PLAYER);
  check(position(), 1175, '播放 1175 ms 后暂停（在两次刷新之间）', PLAYER);
  wait(1200);
  check(position(), 1175, '暂停期间过了 1200 ms', PLAYER);
  press('播放', PLAYER);
  wait(350);
  check(position(), 1525, '恢复播放，再过 350 ms', PLAYER);

  cleanup();
  // region speed-boundary
  openWithFakeClock();
  press('播放', PLAYER);
  wait(125);
  fireEvent.change(screen.getByRole('combobox', { name: '速度' }), { target: { value: '2' } });
  wait(125);
  check(position(), 375, '先以 1× 播放 125 ms，再以 2× 播放 125 ms', PLAYER);
  // endregion speed-boundary
  wait(5000);
  check(position(), 9500, '一直播到末尾', PLAYER);
  press('重新播放', PLAYER);
  check(position(), 0, '在末尾点「重新播放」', PLAYER);
  wait(100);
  check(position(), 200, '仍是 2×，再过 100 ms', PLAYER);
});

requirement('拖动进度会暂停，切换任务会从新日志起点重建', () => {
  openWithFakeClock();
  press('播放', PLAYER);
  wait(200);
  check(position(), 200, '播放 200 ms', PLAYER);
  seek(6100);
  wait(500);
  check(position(), 6100, '拖到 6100 ms，又过了 500 ms', PLAYER);
  press('播放', PLAYER);
  press(/复查差旅制度/);
  wait(600);
  check(position(), 0, '播放中切到另一个任务，过了 600 ms', PLAYER);
  check(
    screen.queryByLabelText('当时的工具参数') !== null,
    false,
    '新任务里还有上一个任务的工具吗',
    PLAYER,
  );
});

requirement('停在末尾时跟随新事件，拖走之后不再跟随', () => {
  openWithFakeClock();
  press(/正在执行的任务/);
  check(rows().length, 3, '打开正在执行的任务，已收到 3 条，事件时间线的条数', PLAYER);
  press('收下一条事件');
  check(rows().length, 4, '停在末尾时又收到一条，事件时间线的条数', PLAYER);
  seek(500);
  press('收下一条事件');
  check(position(), 500, '拖回 500 ms 之后又收到一条，时间条的位置', PLAYER);
  press('播放', PLAYER);
  wait(1200);
  check(rows().length, 5, '从 500 ms 播到末尾（1500 ms），事件时间线的条数', PLAYER);
  press('收下一条事件');
  check(rows().length, 6, '播到末尾之后又收到一条，事件时间线的条数', PLAYER);
  seek(0);
  press(/回到最新/, PLAYER);
  press('收下一条事件');
  check(rows().length, 7, '拖走、点「回到最新」，再收到一条，事件时间线的条数', PLAYER);
});
