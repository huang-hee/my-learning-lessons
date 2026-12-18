import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, test } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type { AgentEvent } from '../solution/src/events.ts';
import type { RunTimeline, ToolSpan } from '../solution/src/model.ts';
import { origin, recordings } from '../solution/src/recordings.ts';
import type * as TimelineModule from '../solution/src/timeline.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { buildTimeline } = (await import(
  join(target, 'src', 'timeline.ts')
)) as typeof TimelineModule;

afterEach(cleanup);

const [travel, cancelled, failed] = recordings;
const time = (offset: number): number => origin + offset;
const statusLabels = {
  queued: '等待开始',
  running: '执行中',
  waiting: '等待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  approved: '已同意',
  rejected: '已拒绝',
} as const;

function show(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'undefined':
      return '缺失';
    default:
      return JSON.stringify(value);
  }
}

function check(actual: unknown, expected: unknown, situation: string, field: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `发生了什么：${situation}\n期望：${field}为 ${show(expected)}\n实际：${field}为 ${show(actual)}`,
    );
  }
}

type Status = keyof typeof statusLabels;

function checkStatus(
  actual: Status | undefined,
  expected: Status,
  situation: string,
  field: string,
): void {
  check(
    actual === undefined ? undefined : (statusLabels[actual] ?? actual),
    statusLabels[expected],
    situation,
    field,
  );
}

function project(runId: string, events: readonly AgentEvent[], nowMs: number): RunTimeline {
  try {
    return buildTimeline(runId, events, nowMs);
  } catch (error) {
    throw new Error(
      `发生了什么：用 ${events.length} 条事件生成任务 ${runId} 的时间线\n期望：处理这些事件并返回可渲染的任务记录\n实际：生成时间线时抛出了异常，检查这组事件处理到哪一步出错`,
      { cause: error },
    );
  }
}

function toolIds(run: RunTimeline): string[] {
  return run.tools.map((tool) => tool.id);
}

function toolWithId(run: RunTimeline, id: string): ToolSpan | undefined {
  return run.tools.find((tool) => tool.id === id);
}

test('没有事件时显示等待开始且没有耗时', () => {
  const run = project(travel.id, [], time(10000));
  const scene = '刚切到尚未收到事件的任务';
  checkStatus(run.status, 'queued', scene, '任务状态');
  check(run.durationMs, null, scene, '没有起点时的任务耗时');
  check(run.tools.length, 0, scene, '工具行数');
});

test('不同任务的同编号事件和同标识工具互不污染', () => {
  const prefix = travel.events.slice(0, 5);
  const mixed = [...cancelled.events, ...prefix];
  const a = project(travel.id, mixed, time(800));
  const b = project(cancelled.id, mixed, time(10000));
  const scene =
    '先收到已取消任务的事件，再收到序号重复且含同一 call_id 的住宿核算事件。应先按任务筛选事件';
  check(a.id, travel.id, scene, '住宿核算任务标识');
  check(a.endedAtMs, null, scene, '仍开放的住宿核算任务终点');
  check(toolIds(a), ['call_calc', 'call_note'], scene, '住宿核算任务的工具标识');
  check(b.id, cancelled.id, scene, '取消样本的任务标识');
  checkStatus(b.status, 'cancelled', scene, '取消样本的任务状态');
  check(toolIds(b), ['call_note'], scene, '取消样本的工具标识');
});

test('重复投递不增加执行行且同名调用各有一行', () => {
  const [start, request, result] = travel.events;
  if (!start || request?.type !== 'tool.requested' || result?.type !== 'tool.completed') {
    throw new Error('示例录制缺少计算器事件');
  }
  const requestAgain = { ...request, seq: 4, data: { ...request.data, call_id: 'call_calc_2' } };
  const resultAgain = {
    ...result,
    seq: 5,
    at: new Date(time(550)).toISOString(),
    data: { call_id: 'call_calc_2', result: { value: 650 } },
  };
  const ordered = [start, request, result, requestAgain, resultAgain];
  const mixed = [...ordered, start, request, resultAgain].reverse();
  const run = project(travel.id, mixed, time(800));
  const scene = '重连收到逆序的重复包，两次计算器调用同名。按 seq 去重并排序，按 call_id 关联结果';
  check(toolIds(run), ['call_calc', 'call_calc_2'], scene, '按请求顺序排列的工具标识');
  check(run.tools[0]?.name, 'calculator', scene, '第一次调用的工具名');
  check(run.tools[0]?.durationMs, 250, scene, '第一次调用的耗时（ms）');
  check(run.tools[1]?.name, 'calculator', scene, '第二次调用的工具名');
  check(run.tools[1]?.durationMs, 350, scene, '第二次调用的耗时（ms）');
});

test('进行中随取样时钟变化而已结束的耗时固定', () => {
  const prefix = travel.events.slice(0, 4);
  const first = project(travel.id, prefix, time(800));
  const second = project(travel.id, prefix, time(1500));
  const end = project(travel.id, travel.events, time(5000));
  const skewed = project(travel.id, prefix, time(500));
  const firstSample = '任务尚未结束，使用第一次取样时刻计算开放行的耗时';
  const secondSample = '只推进取样时钟，计算器已有结果，save_note 仍在执行';
  check(first.durationMs, 800, firstSample, '任务耗时（ms）');
  check(
    first.tools.map((tool) => tool.durationMs),
    [250, 200],
    firstSample,
    'calculator、save_note 的耗时（ms）',
  );
  check(
    second.tools.map((tool) => tool.durationMs),
    [250, 900],
    secondSample,
    'calculator、save_note 的耗时（ms）',
  );
  check(end.durationMs, 3000, '任务完成后继续取样，耗时应停在终态事件时刻', '任务耗时（ms）');
  check(
    skewed.tools[1]?.durationMs,
    0,
    '取样时钟早于 save_note 请求，计算结果需要压到零',
    'save_note 的耗时（ms）',
  );
});

test('按任务终态停止更新并保留已发生的工具结果', () => {
  const [last] = failed.events.slice(-1);
  if (!last) throw new Error('示例录制缺少任务终态');
  const late: AgentEvent = {
    seq: last.seq + 1,
    type: 'run.completed',
    at: new Date(time(2500)).toISOString(),
    data: { output: '晚到的假终态' },
    run_id: failed.id,
  };
  const failure = project(failed.id, [...failed.events, late], time(5000));
  const success = project(travel.id, travel.events, time(5000));
  const afterFailure = '工具超时已导致任务失败，后到的完成事件不能改写终态';
  const afterSuccess = '收到正常样本的最后一条完成事件，先前工具结果仍应保留';
  checkStatus(failure.status, 'failed', afterFailure, '任务状态');
  check(failure.durationMs, 1200, afterFailure, '任务耗时（ms）');
  checkStatus(failure.tools[0]?.status, 'failed', afterFailure, 'slow_task 的状态');
  checkStatus(success.status, 'completed', afterSuccess, '任务状态');
  checkStatus(success.tools[0]?.status, 'completed', afterSuccess, 'calculator 的状态');
});

test('确认阶段嵌在对应工具内且决定只结束确认阶段', () => {
  const prefix = travel.events.slice(0, 5);
  const before = project(travel.id, prefix, time(1250));
  const after = project(travel.id, travel.events.slice(0, 6), time(3000));
  const resolved = travel.events[5];
  if (resolved?.type !== 'tool.approval_resolved') throw new Error('示例录制缺少审批决定');
  const rejection = { ...resolved, data: { ...resolved.data, decision: 'reject' } } as const;
  const rejectionEvents = [...prefix, rejection];
  const rejected = project(travel.id, rejectionEvents, time(3000));
  const toolFailed: AgentEvent = {
    ...resolved,
    seq: resolved.seq + 1,
    at: new Date(time(2300)).toISOString(),
    type: 'tool.failed',
    data: {
      call_id: resolved.data.call_id,
      error: { code: 'tool_rejected', message: '用户拒绝审批' },
    },
  };
  const afterFailure = project(travel.id, [...rejectionEvents, toolFailed], time(3000));

  const pendingNote = toolWithId(before, 'call_note');
  const approvedNote = toolWithId(after, 'call_note');
  const awaiting = '收到审批请求，按 call_id 把确认行挂在 save_note 下';
  checkStatus(before.status, 'waiting', awaiting, '任务状态');
  checkStatus(toolWithId(before, 'call_calc')?.status, 'completed', awaiting, 'calculator 的状态');
  check(toolWithId(before, 'call_calc')?.approvals.length, 0, awaiting, 'calculator 的确认行数');
  checkStatus(pendingNote?.status, 'waiting', awaiting, 'save_note 的状态');
  check(pendingNote?.approvals.length, 1, awaiting, 'save_note 的确认行数');
  checkStatus(pendingNote?.approvals[0]?.status, 'waiting', awaiting, 'save_note 的确认状态');
  check(pendingNote?.approvals[0]?.durationMs, 500, awaiting, 'save_note 的确认耗时（ms）');

  const decided = '已同意且尚未收到工具结果，审批决定只关闭确认行';
  checkStatus(after.status, 'running', decided, '任务状态');
  checkStatus(approvedNote?.status, 'running', decided, 'save_note 的状态');
  check(approvedNote?.approvals.length, 1, decided, 'save_note 的确认行数');
  checkStatus(approvedNote?.approvals[0]?.status, 'approved', decided, 'save_note 的确认状态');
  check(approvedNote?.approvals[0]?.durationMs, 1500, decided, 'save_note 的确认耗时（ms）');

  const denied = '已拒绝且尚未收到 tool.failed，关闭确认行并解除等待状态';
  checkStatus(rejected.status, 'running', denied, '任务状态');
  checkStatus(toolWithId(rejected, 'call_note')?.status, 'running', denied, 'save_note 的状态');
  checkStatus(
    toolWithId(rejected, 'call_note')?.approvals[0]?.status,
    'rejected',
    denied,
    'save_note 的确认状态',
  );
  const failure = '拒绝后收到 tool.failed，工具结束但任务仍可继续';
  checkStatus(afterFailure.status, 'running', failure, '任务状态');
  checkStatus(toolWithId(afterFailure, 'call_note')?.status, 'failed', failure, 'save_note 的状态');
  checkStatus(
    toolWithId(afterFailure, 'call_note')?.approvals[0]?.status,
    'rejected',
    failure,
    'save_note 的确认状态',
  );
});

test('取消时仍开放的工具和确认阶段标记中断并冻结耗时', () => {
  const run = project(cancelled.id, cancelled.events, time(10000));
  const tool = run.tools[0];
  const approval = tool?.approvals[0];
  const awaiting = '任务等待人工确认时收到取消，开放行的耗时应在终态时刻停止';
  checkStatus(run.status, 'cancelled', awaiting, '任务状态');
  check(run.durationMs, 900, awaiting, '任务耗时（ms）');
  checkStatus(tool?.status, 'interrupted', awaiting, 'save_note 的状态');
  check(tool?.durationMs, 700, awaiting, 'save_note 的耗时（ms）');
  checkStatus(approval?.status, 'interrupted', awaiting, 'save_note 的确认状态');
  check(approval?.durationMs, 550, awaiting, 'save_note 的确认耗时（ms）');

  const earlyCancel: AgentEvent = {
    seq: 1,
    run_id: 'run_cancelled_before_start',
    at: new Date(time(100)).toISOString(),
    type: 'run.cancelled',
    data: {},
  };
  const early = project(earlyCancel.run_id, [earlyCancel], time(10000));
  const beforeStart = '首条事件就是 run.cancelled，没有 run.started 可作为起点';
  checkStatus(early.status, 'cancelled', beforeStart, '任务状态');
  check(early.startedAtMs, null, beforeStart, '任务起点');
  check(early.endedAtMs, time(100), beforeStart, '任务终点（时间戳 ms）');
  check(early.durationMs, null, beforeStart, '未知的任务耗时');
});

function button(name: string | RegExp, scene: string): HTMLElement {
  const control = screen.queryByRole('button', { name });
  if (!control) {
    throw new Error(
      `发生了什么：${scene}\n期望：可以找到「${String(name)}」按钮\n实际：没有找到该按钮，检查是否显示并提供了可访问名称`,
    );
  }
  return control;
}

function controlledRegion(control: HTMLElement, scene: string): HTMLElement {
  const id = control.getAttribute('aria-controls');
  const region = id ? document.getElementById(id) : null;
  if (!region) {
    throw new Error(
      `发生了什么：${scene}\n期望：按钮的 aria-controls 指向内容区的 id\n实际：找不到 aria-controls 指向的内容区（属性值为 ${id ?? '缺失'}）`,
    );
  }
  return region;
}

test('键盘可独立折叠各层且接收事件和切换任务不串状态', async () => {
  const user = userEvent.setup();
  render(<App />);
  const initial = '打开默认任务，检查折叠按钮控制的内容';
  const note = button('save_note', initial);
  const task = button('任务执行', initial);
  check(
    within(controlledRegion(task, initial)).queryByRole('button', { name: 'save_note' }) === note,
    true,
    initial,
    '任务按钮关联了包含 save_note 的可访问区域',
  );
  check(
    within(controlledRegion(note, initial)).queryByRole('list', { name: '确认记录' }) !== null,
    true,
    initial,
    'save_note 按钮关联了可见的确认记录',
  );
  note.focus();
  await user.keyboard('{Enter}');
  const collapse = '用 Enter 折叠 save_note 后，确认记录应从可访问树隐藏';
  const collapsed = button('save_note', collapse);
  check(collapsed.getAttribute('aria-expanded'), 'false', collapse, 'save_note 的 aria-expanded');
  controlledRegion(collapsed, collapse);
  check(
    screen.queryByRole('list', { name: '确认记录' }) !== null,
    false,
    collapse,
    '确认记录仍可访问',
  );

  const updates = '重放已收事件并收到审批决定，组件应保留这一工具的折叠状态';
  await user.click(button('重放已收事件', updates));
  await user.click(button('收下一条事件', updates));
  check(
    button('save_note', updates).getAttribute('aria-expanded'),
    'false',
    updates,
    '当前 save_note 的 aria-expanded',
  );

  const parent = '折叠再展开任务，工具应保留各自的折叠偏好';
  await user.click(button('任务执行', parent));
  controlledRegion(button('任务执行', parent), parent);
  check(
    screen.queryByRole('button', { name: 'save_note' }) !== null,
    false,
    parent,
    '任务折叠时 save_note 按钮仍可访问',
  );
  await user.click(button('任务执行', parent));
  check(
    button('save_note', parent).getAttribute('aria-expanded'),
    'false',
    parent,
    '当前 save_note 的 aria-expanded',
  );

  const switched = '切换到另一任务，即使名称和 call_id 一样，也要按新任务的默认状态展示';
  await user.click(button(/取消住宿核对/, switched));
  check(
    button('save_note', switched).getAttribute('aria-expanded'),
    'true',
    switched,
    '另一任务中 save_note 的 aria-expanded',
  );
});
