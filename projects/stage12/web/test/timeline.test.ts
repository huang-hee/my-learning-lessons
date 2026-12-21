import { describe, expect, it } from 'vitest';
import type { Run } from '../src/api.ts';
import { displayInput, projectRun, withTravelScenario, type RunEvent } from '../src/timeline.ts';

const run: Run = {
  id: 'run_travel',
  sessionId: 'session_1',
  input: '[[scenario:travel-note]] 核对上海差旅费用',
  status: 'queued',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastSeq: 0,
};

const now = run.createdAt;
const finding = '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。';
const content = `${finding}\n依据：《差旅管理办法》第 4.2 条（示例资料）。`;

function event(seq: number, eventType: string, data: unknown = {}): RunEvent {
  return { runId: run.id, seq, eventType, occurredAt: now, data };
}

const initial = [
  event(1, 'run.started'),
  event(2, 'tool.requested', { call_id: 'tool_1', name: 'save_note' }),
  event(3, 'tool.approval_required', {
    call_id: 'tool_1',
    name: 'save_note',
    arguments: { title: '上海差旅费用核对', content },
  }),
];

describe('工作台运行投影', () => {
  it('从真实形状的审批参数投影待保存笔记和引用，回放可单独定位决策', () => {
    const waiting = projectRun(run, initial);
    expect(waiting).toMatchObject({
      status: 'waiting_approval',
      lastSeq: 3,
      approvals: [{ callId: 'tool_1', status: 'pending', requestedSeq: 3, resolvedSeq: null }],
      references: [{ title: '差旅管理办法 第 4.2 条', excerpt: finding, eventSeq: 3 }],
    });

    const reply = `已保存笔记「上海差旅费用核对」。\n\n${content}`;
    const live = [
      ...initial,
      event(4, 'tool.approval_resolved', { call_id: 'tool_1', decision: 'approve' }),
      event(5, 'tool.completed', { call_id: 'tool_1', result: { note_id: 'note_1' } }),
      event(6, 'message.delta', { message_id: 'msg_1', delta: '已保存' }),
      event(7, 'message.completed', { message_id: 'msg_1', content: reply }),
      event(8, 'run.completed', { output: reply }),
    ];

    expect(projectRun(run, live.slice(0, 6)).messages).toEqual([
      { id: 'msg_1', content: '已保存', completed: false },
    ]);
    const completed = projectRun(run, live);
    expect(completed).toMatchObject({
      status: 'completed',
      lastSeq: 8,
      approvals: [{ status: 'approved', resolvedSeq: 4 }],
      messages: [{ id: 'msg_1', content: reply, completed: true }],
      output: reply,
      references: waiting.references,
    });
    expect(waiting.approvals[0]?.status).toBe('pending');
  });

  it('去除重复事件与其他运行的事件，补齐缺口后才应用后续消息', () => {
    const delta = event(4, 'message.delta', { message_id: 'msg_1', delta: 'A' });
    const later = event(5, 'message.delta', { message_id: 'msg_1', delta: 'B' });
    const wrongRun = { ...delta, runId: 'another_run' };
    expect(projectRun(run, [later, ...initial, wrongRun]).lastSeq).toBe(3);
    expect(projectRun(run, [later, wrongRun, delta, ...initial, delta]).messages).toEqual([
      { id: 'msg_1', content: 'AB', completed: false },
    ]);
  });

  it('保留拒绝决定或中止未完成审批，并从最终回复提取示例引用', () => {
    const rejected = projectRun(run, [
      ...initial,
      event(4, 'tool.approval_resolved', { call_id: 'tool_1', decision: 'reject' }),
      event(5, 'tool.failed', { call_id: 'tool_1', error: { code: 'tool_rejected' } }),
      event(6, 'run.completed', { output: '审批已拒绝，未保存。' }),
    ]);
    expect(rejected).toMatchObject({ status: 'completed', approvals: [{ status: 'rejected' }] });
    const cancelled = projectRun(run, [...initial, event(4, 'run.cancelled')]);
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      approvals: [{ status: 'interrupted', resolvedSeq: 4 }],
    });
    const finalMessage = projectRun(run, [
      event(1, 'run.started'),
      event(2, 'message.completed', { message_id: 'msg_1', content }),
      event(3, 'run.failed', { error: { message: '模型流中断' } }),
    ]);
    expect(finalMessage).toMatchObject({
      status: 'failed',
      error: '模型流中断',
      references: [{ eventSeq: 2, excerpt: finding }],
    });
  });

  it.each([
    '请核对上海差旅住宿费，并保存核对笔记',
    '请核对上海差旅住宿费，并保存核对笔记。',
    '请核对上海差旅住宿费，并保存核对笔记！',
    '请核对上海差旅住宿费, 并保存核对笔记.',
  ])('明确的差旅示例进入审批场景（%s）', (input) => {
    expect(withTravelScenario(input)).toBe(`[[scenario:travel-note]] ${input}`);
  });

  it.each([
    '请介绍工作台',
    '核对上海差旅费用',
    '请核对上海差旅住宿费，并保存核对笔记，然后告诉我如何报销',
    '[[scenario:slow]] 请核对上海差旅住宿费，并保存核对笔记。',
    '请核对上海差旅住宿费，并保存核对笔记。 [[scenario:travel-note]]',
  ])('普通输入及显式场景原样提交（%s）', (input) => {
    expect(withTravelScenario(input)).toBe(input);
  });

  it('回放显示用户原始输入', () => {
    expect(displayInput('[[scenario:slow]] 慢速回复')).toBe('慢速回复');
    expect(displayInput(run.input)).toBe('核对上海差旅费用');
  });
});
