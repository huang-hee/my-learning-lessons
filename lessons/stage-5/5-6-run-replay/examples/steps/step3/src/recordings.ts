import type { RunEvent } from './events.ts';

export const recordings = [
  {
    id: 'run_travel_recorded',
    label: '差旅制度核对',
    runLabel: '住宿上限与留档',
    prompt: '住宿每晚能报多少？核对原文后保存一条差旅笔记。',
  },
  {
    id: 'run_travel_cancelled',
    label: '复查差旅制度',
    runLabel: '另一条执行记录',
    prompt: '再核对一次差旅住宿上限。',
  },
] as const;

const [recorded, cancelled] = recordings;
const argumentsBefore = { title: '差旅政策', content: '住宿上限为每晚 650 元。' };
const argumentsAfter = {
  title: '差旅政策 · 住宿',
  content: '住宿上限为每晚 650 元。依据：travel / expense-policy / v2。',
};

type EventBody = {
  [Type in RunEvent['type']]: Pick<Extract<RunEvent, { type: Type }>, 'type' | 'data'>;
}[RunEvent['type']];

function entry(runId: string, seq: number, offsetMs: number, body: EventBody): RunEvent {
  return {
    ...body,
    run_id: runId,
    seq,
    at: new Date(Date.UTC(2026, 0, 1) + offsetMs).toISOString(),
  };
}

const opening = '正在核对差旅制度。';
const replyStart = '经核对，';
const replyRest = '住宿上限为每晚 650 元（差旅制度第 2 版）。核对笔记已保存。';
const finalReply = replyStart + replyRest;
const firstDelta = entry(recorded.id, 2, 1100, {
  type: 'message.delta',
  data: { message_id: 'msg_checking', delta: opening },
});

export const recordingEvents: readonly RunEvent[] = [
  entry(recorded.id, 1, 0, { type: 'run.started', data: {} }),
  firstDelta,
  entry(recorded.id, 3, 1100, {
    type: 'message.completed',
    data: { message_id: 'msg_checking', content: opening },
  }),
  entry(recorded.id, 5, 3500, {
    type: 'tool.approval_required',
    data: { call_id: 'call_note', name: 'save_note', arguments: argumentsBefore },
  }),
  entry(cancelled.id, 1, 0, { type: 'run.started', data: {} }),
  entry(recorded.id, 4, 2400, {
    type: 'tool.requested',
    data: { call_id: 'call_note', name: 'save_note', arguments: argumentsBefore },
  }),
  firstDelta,
  entry(recorded.id, 6, 6100, {
    type: 'tool.approval_resolved',
    data: { call_id: 'call_note', decision: 'approve', arguments: argumentsAfter },
  }),
  entry(recorded.id, 7, 7500, {
    type: 'tool.completed',
    data: { call_id: 'call_note', result: { note_id: 'note_travel_v2' } },
  }),
  entry(recorded.id, 8, 7500, {
    type: 'message.delta',
    data: { message_id: 'msg_travel', delta: replyStart },
  }),
  entry(recorded.id, 9, 9000, {
    type: 'message.delta',
    data: { message_id: 'msg_travel', delta: replyRest },
  }),
  entry(recorded.id, 10, 9000, {
    type: 'message.completed',
    data: { message_id: 'msg_travel', content: finalReply },
  }),
  entry(recorded.id, 11, 9500, {
    type: 'run.completed',
    data: { output: finalReply },
  }),
  entry(cancelled.id, 2, 850, {
    type: 'message.delta',
    data: { message_id: 'msg_cancelled', delta: '正在复查原文。' },
  }),
  entry(cancelled.id, 3, 2300, { type: 'run.cancelled', data: {} }),
];
