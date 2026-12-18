import type { AgentEvent } from './events.ts';

type Entry = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Omit<Event, 'seq' | 'run_id' | 'at'>
    : never
  : never;

export const origin = Date.parse('2026-01-01T08:00:00.000Z');

function record(runId: string, entries: readonly (readonly [number, Entry])[]): AgentEvent[] {
  return entries.map(([elapsed, event], index) => ({
    ...event,
    seq: index + 1,
    run_id: runId,
    at: new Date(origin + elapsed).toISOString(),
  }));
}

const calculator = {
  type: 'tool.requested',
  data: { call_id: 'call_calc', name: 'calculator', arguments: { expression: '650 * 2' } },
} as const;

const note = {
  call_id: 'call_note',
  name: 'save_note',
  arguments: { title: '差旅制度核对', content: '制度第 2 版：住宿每晚 650 元，两晚合计 1300 元。' },
};

const travelReply = '两晚合计 1300 元，已保存核对笔记。';

export const recordings = [
  {
    id: 'run_travel',
    title: '核算两晚住宿',
    description: 'travel/expense-policy 第 2 版 · 每晚 650 元',
    initialCount: 5,
    events: record('run_travel', [
      [0, { type: 'run.started', data: {} }],
      [200, calculator],
      [450, { type: 'tool.completed', data: { call_id: 'call_calc', result: { value: 1300 } } }],
      [600, { type: 'tool.requested', data: note }],
      [750, { type: 'tool.approval_required', data: note }],
      [
        2250,
        {
          type: 'tool.approval_resolved',
          data: { call_id: note.call_id, decision: 'approve', arguments: note.arguments },
        },
      ],
      [
        2600,
        {
          type: 'tool.completed',
          data: { call_id: note.call_id, result: { note_id: 'note_travel' } },
        },
      ],
      [2750, { type: 'message.delta', data: { message_id: 'msg_travel', delta: travelReply } }],
      [
        2880,
        {
          type: 'message.completed',
          data: { message_id: 'msg_travel', content: travelReply },
        },
      ],
      [3000, { type: 'run.completed', data: { output: travelReply } }],
    ]),
  },
  {
    id: 'run_cancelled',
    title: '取消住宿核对',
    description: '请求写入笔记后取消 · 观察提前结束',
    initialCount: 4,
    events: record('run_cancelled', [
      [0, { type: 'run.started', data: {} }],
      [200, { type: 'tool.requested', data: note }],
      [350, { type: 'tool.approval_required', data: note }],
      [900, { type: 'run.cancelled', data: {} }],
    ]),
  },
  {
    id: 'run_failed',
    title: '核对失败',
    description: '工具超时 · 检查工具与任务终态',
    initialCount: 4,
    events: record('run_failed', [
      [0, { type: 'run.started', data: {} }],
      [
        200,
        {
          type: 'tool.requested',
          data: { call_id: 'call_slow', name: 'slow_task', arguments: { seconds: 5 } },
        },
      ],
      [
        1200,
        {
          type: 'tool.failed',
          data: {
            call_id: 'call_slow',
            error: { code: 'tool_timeout', message: '等候工具结果超时' },
          },
        },
      ],
      [
        1200,
        {
          type: 'run.failed',
          data: { error: { code: 'tool_timeout', message: '任务因工具超时而失败' } },
        },
      ],
    ]),
  },
] as const;
