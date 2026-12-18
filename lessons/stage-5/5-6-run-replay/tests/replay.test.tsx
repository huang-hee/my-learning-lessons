import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';
import type { App as AppComponent } from '../solution/src/App.tsx';
import type { ReplayEntry, RunEvent } from '../solution/src/events.ts';
import type { jump as jumpFn } from '../solution/src/jump.ts';
import type { normalizeReplay as normalizeFn } from '../solution/src/normalizeReplay.ts';
import type { projectReplay as projectFn } from '../solution/src/projectReplay.ts';
import { recordingEvents, recordings } from '../solution/src/recordings.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as { App: typeof AppComponent };
const { normalizeReplay } = (await import(join(target, 'src', 'normalizeReplay.ts'))) as {
  normalizeReplay: typeof normalizeFn;
};
const { projectReplay } = (await import(join(target, 'src', 'projectReplay.ts'))) as {
  projectReplay: typeof projectFn;
};
const { jump } = (await import(join(target, 'src', 'jump.ts'))) as { jump: typeof jumpFn };
const finalReplyText = '经核对，住宿上限为每晚 650 元（差旅制度第 2 版）。核对笔记已保存。';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function verify<T>(scene: string, expected: T, actual: T) {
  const describe = (value: T) => JSON.stringify(value) ?? String(value);
  if (describe(actual) !== describe(expected)) {
    throw new Error(`发生了什么：${scene}\n期望：${describe(expected)}\n实际：${describe(actual)}`);
  }
}

function requirement(name: string, verifyBehavior: () => void) {
  test(name, () => {
    try {
      verifyBehavior();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('发生了什么：')) throw error;
      const kind = error instanceof Error ? error.name : typeof error;
      throw new Error(
        `发生了什么：检查「${name}」时程序提前退出。\n期望：返回状态并让页面继续响应。\n实际：遇到 ${kind}，未能读到预期的状态。请检查该步改动的返回值和分支。`,
        { cause: error },
      );
    }
  });
}

function recorded(seq: number, milliseconds: number, runId = 'run_check') {
  return {
    seq,
    run_id: runId,
    type: 'message.delta',
    at: new Date(Date.UTC(2026, 1, 1) + milliseconds).toISOString(),
    data: { message_id: 'msg_check', delta: String(seq) },
  } satisfies RunEvent;
}

function entries(...offsets: number[]): ReplayEntry[] {
  return offsets.map((offsetMs, index) => ({ event: recorded(index + 1, offsetMs), offsetMs }));
}

// #region fake-clock
function startWithClock() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

function elapsed(ms: number) {
  void act(() => {
    vi.advanceTimersByTime(ms);
  });
}
// #endregion fake-clock

function press(label: string) {
  const button = screen.queryByRole('button', { name: label });
  verify(`找到并操作「${label}」按钮`, true, button !== null);
  fireEvent.click(button!);
}

function playhead() {
  return screen.getByRole<HTMLInputElement>('slider', { name: '回放位置' });
}

function seek(ms: number) {
  fireEvent.change(playhead(), { target: { value: String(ms) } });
}

function status() {
  return screen.getByRole('status', { name: '任务状态' }).textContent;
}

requirement('回放只读取选中任务并按序号去重排序', () => {
  const initial = recorded(1, 0);
  const packet = recorded(3, 500);
  const duplicate = { ...packet, data: { ...packet.data, delta: '重复包中的不同文字' } };
  const source = Object.freeze([
    packet,
    recorded(3, 100, 'run_other'),
    initial,
    duplicate,
    recorded(2, 400),
  ]);
  const timeline = normalizeReplay(source, 'run_check');
  verify(
    '乱序日志含重复包和另一任务的同号事件，按选中任务的序号重建',
    [1, 2, 3],
    timeline.map(({ event }) => event.seq),
  );
  verify(
    '其他任务的同号事件不应覆盖选中任务',
    ['run_check', 'run_check', 'run_check'],
    timeline.map(({ event }) => event.run_id),
  );
  const retained = timeline[2]?.event;
  verify(
    '同一任务收到同序号的不同正文时保留首份',
    packet.data.delta,
    retained?.type === 'message.delta' ? retained.data.delta : undefined,
  );
  verify('没有找到对应的任务', [], normalizeReplay(source, 'run_missing'));
});

requirement('时间戳回跳时保留事件顺序并让游标时间单调', () => {
  const timeline = normalizeReplay(
    [recorded(2, 600), recorded(3, 500), recorded(1, 100), recorded(4, 700)],
    'run_check',
  );
  verify(
    '序号 3 的时钟比序号 2 早，仍在序号 2 的位置之后应用',
    [
      [1, 0],
      [2, 500],
      [3, 500],
      [4, 600],
    ],
    timeline.map(({ event, offsetMs }) => [event.seq, offsetMs]),
  );
});

requirement('游标恰好到达事件时才显示该事件的内容', () => {
  const source = entries(0, 500, 500, 900);
  const before = projectReplay(source, 499);
  const on = projectReplay(source, 500);
  verify('游标停在 499 ms', '1', before.messages.get('msg_check'));
  verify('到达 500 ms，同时应用两条 500 ms 的事件', '123', on.messages.get('msg_check'));
  verify(
    '时间线不显示第 4 条尚未发生的事件',
    [1, 2, 3],
    on.visible.map(({ event }) => event.seq),
  );
  verify('重建新位置时不回写之前的快照', '1', before.messages.get('msg_check'));

  const timeline = [0, 1100, 1100, 2400, 3500, 6100, 7500, 7500, 9000, 9000, 9500].map(
    (offsetMs, index) => ({
      offsetMs,
      event: recordingEvents.find(
        ({ run_id, seq }) => run_id === recordings[0].id && seq === index + 1,
      )!,
    }),
  );
  const beforeResult = projectReplay(timeline, 7499);
  const withResult = projectReplay(timeline, 7500);
  verify(
    '7499 ms 尚未收到工具完成事件',
    false,
    beforeResult.visible.some(({ event }) => event.type === 'tool.completed'),
  );
  verify('7499 ms 尚未显示工具结果', undefined, beforeResult.tools.get('call_note')?.result);
  verify(
    '7500 ms 已收到工具完成事件',
    true,
    withResult.visible.some(({ event }) => event.type === 'tool.completed'),
  );
  verify(
    '7500 ms 才显示已保存的笔记编号',
    { note_id: 'note_travel_v2' },
    withResult.tools.get('call_note')?.result,
  );
  verify('工具完成这一刻，任务继续运行', '运行中', withResult.status);
  verify('7499 ms 尚未显示工具之后的回复', undefined, beforeResult.messages.get('msg_travel'));

  verify(
    '8999 ms 的末轮回复只显示此前的增量',
    '经核对，',
    projectReplay(timeline, 8999).messages.get('msg_travel'),
  );
  const finalFrame = projectReplay(timeline, 9000);
  verify(
    '9000 ms 用完整回复替换同一消息的增量',
    finalReplyText,
    finalFrame.messages.get('msg_travel'),
  );
  verify(
    '先于工具完成的核对提示仍是独立消息',
    '正在核对差旅制度。',
    finalFrame.messages.get('msg_checking'),
  );

  verifyTerminalEvents(timeline);
});

function verifyTerminalEvents(timeline: ReplayEntry[]) {
  const approval = timeline.filter(({ offsetMs }) => offsetMs <= 3500);
  const runId = recordings[0].id;
  const rejected: ReplayEntry[] = [
    ...approval,
    {
      offsetMs: 4200,
      event: {
        ...recorded(6, 4200, runId),
        type: 'tool.approval_resolved',
        data: { call_id: 'call_note', decision: 'reject', arguments: { title: '差旅政策' } },
      },
    },
    {
      offsetMs: 4300,
      event: {
        ...recorded(7, 4300, runId),
        type: 'tool.failed',
        data: { call_id: 'call_note', error: { code: 'tool_rejected', message: '用户拒绝执行' } },
      },
    },
    {
      offsetMs: 4400,
      event: {
        ...recorded(8, 4400, runId),
        type: 'run.failed',
        data: { error: { code: 'context_lost', message: '任务上下文丢失' } },
      },
    },
  ];
  const afterRejection = projectReplay(rejected, 4200);
  verify(
    '确认被拒绝时显示该工具的拒绝决定',
    '已拒绝',
    afterRejection.tools.get('call_note')?.phase,
  );
  verify('确认被拒绝后任务恢复运行', '运行中', afterRejection.status);
  const afterToolError = projectReplay(rejected, 4300);
  verify('工具失败事件更新对应调用', '工具失败', afterToolError.tools.get('call_note')?.phase);
  verify('工具错误保存在对应调用上', '用户拒绝执行', afterToolError.tools.get('call_note')?.error);
  verify('单独一次工具失败后任务继续运行', '运行中', afterToolError.status);
  const afterRunError = projectReplay(rejected, 4400);
  verify('任务失败事件才让任务结束', '失败', afterRunError.status);
  verify('任务失败摘要来自任务自身的错误', '任务上下文丢失', afterRunError.summary);
  verify('任务失败时保留工具原有失败状态', '工具失败', afterRunError.tools.get('call_note')?.phase);

  const cancelled: ReplayEntry[] = [
    ...approval,
    { offsetMs: 4200, event: { ...recorded(6, 4200, runId), type: 'run.cancelled', data: {} } },
  ];
  const afterCancel = projectReplay(cancelled, 4200);
  verify('等待确认时取消任务', '已取消', afterCancel.status);
  verify('取消时将等待确认的工具标为已中断', '已中断', afterCancel.tools.get('call_note')?.phase);
  verify(
    '取消后回退到取消之前，再次显示当时的等待状态',
    '等待确认',
    projectReplay(cancelled, 4199).tools.get('call_note')?.phase,
  );
  verify(
    '任务结束时保留已完成的工具状态',
    '工具完成',
    projectReplay(timeline, 9500).tools.get('call_note')?.phase,
  );
}

requirement('任意回退会恢复历史快照且重复经过工具结果保持只读', () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('回放无需联网'));
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {});
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
  render(<App />);

  seek(9500);
  verify('拖到录制末尾', '已完成', status());
  verify('末尾只显示一次完整回复', 1, screen.queryAllByText(finalReplyText).length);
  verify(
    '查看记录里的工具结果',
    true,
    screen.getByLabelText('当时的工具结果').textContent?.includes('note_travel_v2'),
  );
  seek(3500);
  verify('回到等待确认', '等待确认', status());
  verify('回退后隐藏未来工具结果', false, screen.queryByLabelText('当时的工具结果') !== null);
  verify('回退后隐藏最终回复', false, screen.queryByText(/核对笔记已保存。/) !== null);
  const beforeApproval = ['差旅政策', '住宿上限为每晚 650 元。'];
  const shownArguments = () => {
    const text = screen.getByLabelText('当时的工具参数').textContent ?? '';
    const parameters = JSON.parse(text) as { title?: string; content?: string };
    return [parameters.title, parameters.content];
  };
  verify('回到 3500 ms 时恢复原题名和无出处的原文', beforeApproval, shownArguments());
  seek(6099);
  verify('6099 ms 的参数仍是确认前的完整内容', beforeApproval, shownArguments());
  seek(6100);
  verify(
    '6100 ms 到达确认事件后才显示新题名和出处',
    ['差旅政策 · 住宿', '住宿上限为每晚 650 元。依据：travel / expense-policy / v2。'],
    shownArguments(),
  );
  seek(9500);
  verify(
    '再次到末尾还原同一个工具结果',
    true,
    screen.getByLabelText('当时的工具结果').textContent?.includes('note_travel_v2'),
  );
  verify(
    '前后拖动并重复经过历史工具步骤',
    [0, 0, 0],
    [fetch.mock.calls.length, send.mock.calls.length, setItem.mock.calls.length],
  );
});

requirement('前后跳转落在严格相邻的事件时间', () => {
  const timeline = entries(0, 300, 300, 700);
  verify('从 300 ms 的两条同刻事件跳到下一事件', 700, jump(timeline, 300, 'next'));
  verify('从 300 ms 的两条同刻事件跳到上一事件', 0, jump(timeline, 300, 'previous'));
  verify('在 0 ms 跳到上一事件时留在开头', 0, jump(timeline, 0, 'previous'));
  verify('在 700 ms 跳到下一事件时留在末尾', 700, jump(timeline, 700, 'next'));

  render(<App />);
  seek(1700);
  press('下一事件');
  verify('从两条事件之间往后走', '2400', playhead().value);
  press('上一事件');
  verify('回跳到前一条事件所在时刻', '1100', playhead().value);
});

requirement('播放可暂停且恢复后不计入暂停的时间', () => {
  startWithClock();
  press('播放');
  elapsed(1175);
  press('暂停');
  verify('暂停发生在相邻两次刷新之间', '1175', playhead().value);
  elapsed(1200);
  verify('暂停期间等待 1200 ms', '1175', playhead().value);
  press('播放');
  elapsed(350);
  verify('从原位置再播 350 ms', '1525', playhead().value);
});

requirement('切换倍速按各段实际时间推进并在末尾停住', () => {
  // #region speed-boundary
  startWithClock();
  press('播放');
  elapsed(125);
  fireEvent.change(screen.getByRole('combobox', { name: '速度' }), { target: { value: '2' } });
  elapsed(125);
  verify('先以 1× 播放 125 ms，再以 2× 播放 125 ms', '375', playhead().value);
  // #endregion speed-boundary
  elapsed(5000);
  verify('进度到末尾后停止递增', '9500', playhead().value);
  verify('末尾呈现重新播放操作', true, screen.queryByRole('button', { name: '重新播放' }) !== null);
  press('重新播放');
  verify('重新播放回到录制起点', '0', playhead().value);
});

requirement('拖动进度会暂停，切换任务会从新日志起点重建', () => {
  startWithClock();
  press('播放');
  elapsed(200);
  seek(6100);
  elapsed(500);
  verify('拖动后经过 500 ms 不自动推进', '6100', playhead().value);
  press('播放');
  fireEvent.click(screen.getByRole('button', { name: /复查差旅制度/ }));
  elapsed(600);
  verify('切换后旧录制停止推进', '0', playhead().value);
  verify('新录制此前从未执行保存笔记', false, screen.queryByLabelText('当时的工具参数') !== null);
  seek(2300);
  verify('新录制末尾按独立事件重建', '已取消', status());
});
