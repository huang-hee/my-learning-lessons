// 五段本地录制。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';

export type Recording = {
  id: string;
  label: string;
  runLabel: string;
  prompt: string;
  /** 打开时已经收到的事件 */
  events: readonly AgentEvent[];
  /** 还没到的事件，由页面上的按钮一条条递交 */
  live?: readonly AgentEvent[];
};

type EventBody = {
  [Type in AgentEvent['type']]: Pick<Extract<AgentEvent, { type: Type }>, 'type' | 'data'>;
}[AgentEvent['type']];

function entry(runId: string, seq: number, offsetMs: number, body: EventBody): AgentEvent {
  return {
    ...body,
    run_id: runId,
    seq,
    at: new Date(Date.UTC(2026, 0, 1) + offsetMs).toISOString(),
  };
}

const note = { title: '差旅政策', content: '住宿上限为每晚 650 元。' };
const editedNote = {
  title: '差旅政策 · 住宿',
  content: '住宿上限为每晚 650 元。依据：travel / expense-policy / v2。',
};
const opening = '正在核对差旅制度。';
const replyStart = '经核对，';
const replyRest = '住宿上限为每晚 650 元（差旅制度第 2 版）。核对笔记已保存。';
const finalReply = replyStart + replyRest;

const RECORDED = 'run_travel_recorded';
const CANCELLED = 'run_travel_cancelled';
const firstDelta = entry(RECORDED, 2, 1100, {
  type: 'message.delta',
  data: { message_id: 'msg_checking', delta: opening },
});

/** 两个任务的事件混在一起，有重复，第 5 条先于第 4 条到 */
const mixed: readonly AgentEvent[] = [
  entry(RECORDED, 1, 0, { type: 'run.started', data: {} }),
  firstDelta,
  entry(RECORDED, 3, 1100, {
    type: 'message.completed',
    data: { message_id: 'msg_checking', content: opening },
  }),
  entry(RECORDED, 5, 3500, {
    type: 'tool.approval_required',
    data: { call_id: 'call_note', name: 'save_note', arguments: note },
  }),
  entry(CANCELLED, 1, 0, { type: 'run.started', data: {} }),
  entry(RECORDED, 4, 2400, {
    type: 'tool.requested',
    data: { call_id: 'call_note', name: 'save_note', arguments: note },
  }),
  firstDelta,
  entry(RECORDED, 6, 6100, {
    type: 'tool.approval_resolved',
    data: { call_id: 'call_note', decision: 'approve', arguments: editedNote },
  }),
  entry(RECORDED, 7, 7500, {
    type: 'tool.completed',
    data: { call_id: 'call_note', result: { note_id: 'note_travel_v2' } },
  }),
  entry(RECORDED, 8, 7500, {
    type: 'message.delta',
    data: { message_id: 'msg_travel', delta: replyStart },
  }),
  entry(RECORDED, 9, 9000, {
    type: 'message.delta',
    data: { message_id: 'msg_travel', delta: replyRest },
  }),
  entry(RECORDED, 10, 9000, {
    type: 'message.completed',
    data: { message_id: 'msg_travel', content: finalReply },
  }),
  entry(RECORDED, 11, 9500, { type: 'run.completed', data: { output: finalReply } }),
  entry(CANCELLED, 2, 850, {
    type: 'message.delta',
    data: { message_id: 'msg_cancelled', delta: '正在复查原文。' },
  }),
  entry(CANCELLED, 3, 2300, { type: 'run.cancelled', data: {} }),
  // 取消之后才到的完成：日志里留着，结论不变
  entry(CANCELLED, 4, 2640, { type: 'run.completed', data: { output: '复查完成。' } }),
];

const HOUR = 3_600_000;
const overnight = (seq: number, offsetMs: number, body: EventBody) =>
  entry('run_overnight', seq, offsetMs, body);
const waited: readonly AgentEvent[] = [
  overnight(1, 0, { type: 'run.started', data: {} }),
  overnight(2, 800, {
    type: 'tool.requested',
    data: { call_id: 'call_night', name: 'save_note', arguments: note },
  }),
  overnight(3, 1000, {
    type: 'tool.approval_required',
    data: { call_id: 'call_night', name: 'save_note', arguments: note },
  }),
  overnight(4, 1000 + 2 * HOUR, {
    type: 'tool.approval_resolved',
    data: { call_id: 'call_night', decision: 'approve', arguments: note },
  }),
  overnight(5, 1450 + 2 * HOUR, {
    type: 'tool.completed',
    data: { call_id: 'call_night', result: { note_id: 'note_night' } },
  }),
  overnight(6, 2050 + 2 * HOUR, { type: 'run.completed', data: { output: '笔记已保存。' } }),
];

const lost = (seq: number, offsetMs: number, body: EventBody) =>
  entry('run_lost', seq, offsetMs, body);
/** 第 4 条（计算器的结果）没有录下来 */
const incomplete: readonly AgentEvent[] = [
  lost(1, 0, { type: 'run.started', data: {} }),
  lost(2, 400, {
    type: 'message.delta',
    data: { message_id: 'msg_lost', delta: '先算三晚的上限。' },
  }),
  lost(3, 900, {
    type: 'tool.requested',
    data: { call_id: 'call_sum', name: 'calculator', arguments: { expression: '650 * 3' } },
  }),
  lost(5, 1600, {
    type: 'message.delta',
    data: { message_id: 'msg_lost_end', delta: '三晚合计 1950 元。' },
  }),
  lost(6, 2000, { type: 'run.completed', data: { output: '三晚合计 1950 元。' } }),
];

const now = (seq: number, offsetMs: number, body: EventBody) =>
  entry('run_live', seq, offsetMs, body);
const running: readonly AgentEvent[] = [
  now(1, 0, { type: 'run.started', data: {} }),
  now(2, 500, {
    type: 'tool.requested',
    data: { call_id: 'call_live', name: 'calculator', arguments: { expression: '650 * 5' } },
  }),
  now(3, 900, {
    type: 'tool.completed',
    data: { call_id: 'call_live', result: { value: 3250 } },
  }),
  now(4, 1400, {
    type: 'tool.requested',
    data: { call_id: 'call_live_note', name: 'save_note', arguments: note },
  }),
  now(5, 1500, {
    type: 'tool.approval_required',
    data: { call_id: 'call_live_note', name: 'save_note', arguments: note },
  }),
  now(6, 2800, {
    type: 'tool.approval_resolved',
    data: { call_id: 'call_live_note', decision: 'reject', arguments: note },
  }),
  now(7, 2850, {
    type: 'tool.failed',
    data: {
      call_id: 'call_live_note',
      error: { code: 'tool_rejected', message: '用户拒绝了这次调用' },
    },
  }),
  now(8, 3600, { type: 'run.completed', data: { output: '五晚合计 3250 元，笔记没有保存。' } }),
];

export const recordings: readonly [Recording, ...Recording[]] = [
  {
    id: RECORDED,
    label: '差旅制度核对',
    runLabel: '住宿上限与留档',
    prompt: '住宿每晚能报多少？核对原文后保存一条差旅笔记。',
    events: mixed,
  },
  {
    id: CANCELLED,
    label: '复查差旅制度',
    runLabel: '取消之后又收到完成',
    prompt: '再核对一次差旅住宿上限。',
    events: mixed,
  },
  {
    id: 'run_overnight',
    label: '等了两小时才确认',
    runLabel: '长时间的等待会压缩',
    prompt: '保存差旅笔记，等我开完会再确认。',
    events: waited,
  },
  {
    id: 'run_lost',
    label: '核算三晚住宿',
    runLabel: '录制缺了一条',
    prompt: '三晚住宿最多能报多少？',
    events: incomplete,
  },
  {
    id: 'run_live',
    label: '正在执行的任务',
    runLabel: '边接收边回看',
    prompt: '算五晚的上限，再存一条笔记。',
    events: running.slice(0, 3),
    live: running.slice(3),
  },
];
