import type { Citation, Command, RunEvent } from './events.ts';

export const liveRunId = 'run-travel';
export const failedRunId = 'run-network';
export const note = {
  title: '上海差旅费用核对',
  content: '住宿 680 元/晚，上限 650 元/晚，超出 30 元/晚。建议补充说明。',
};

const reference: Citation = {
  sourceId: 'travel-policy-4.2',
  title: '《差旅管理办法》第 4.2 条',
  excerpt: '示例资料：上海住宿上限为 650 元/晚。超过上限时补充说明。',
};

export const sampleSources = new Map<string, readonly Citation[]>([['draft', [reference]]]);

function stamp(events: readonly RunEvent[]): readonly RunEvent[] {
  const start = Date.UTC(2026, 0, 6, 9);
  return events.map((event) => ({
    ...event,
    occurredAt: new Date(start + event.seq * 1000).toISOString(),
  }));
}

export const liveRecording = stamp([
  { runId: liveRunId, seq: 1, eventType: 'run.started', data: {} },
  {
    runId: liveRunId,
    seq: 2,
    eventType: 'message.delta',
    data: { message_id: 'draft', delta: '上海住宿 680 元/晚，' },
  },
  {
    runId: liveRunId,
    seq: 3,
    eventType: 'message.delta',
    data: { message_id: 'draft', delta: '超出上限 30 元/晚。' },
  },
  {
    runId: liveRunId,
    seq: 4,
    eventType: 'message.completed',
    data: { message_id: 'draft', content: note.content },
  },
  {
    runId: liveRunId,
    seq: 5,
    eventType: 'tool.requested',
    data: { call_id: 'call-save', name: 'save_note', arguments: note },
  },
  {
    runId: liveRunId,
    seq: 6,
    eventType: 'tool.approval_required',
    data: { call_id: 'call-save', name: 'save_note', arguments: note },
  },
]);

export const failedRecording = stamp([
  { runId: failedRunId, seq: 1, eventType: 'run.started', data: {} },
  {
    runId: failedRunId,
    seq: 2,
    eventType: 'run.failed',
    data: { error: { code: 'model_error', message: '模型服务未在时限内响应' } },
  },
]);

export function recordCommand(command: Command): readonly RunEvent[] {
  const { runId } = command;
  if (command.kind === 'cancel') {
    return stamp([{ runId, seq: 7, eventType: 'run.cancelled', data: {} }]);
  }

  const { callId, decision } = command;
  const toolResult: RunEvent =
    decision === 'approve'
      ? {
          runId,
          seq: 8,
          eventType: 'tool.completed',
          data: { call_id: callId, result: { note_id: 'note-travel' } },
        }
      : {
          runId,
          seq: 8,
          eventType: 'tool.failed',
          data: {
            call_id: callId,
            error: { code: 'tool_rejected', message: '用户拒绝执行这个工具调用' },
          },
        };
  return stamp([
    {
      runId,
      seq: 7,
      eventType: 'tool.approval_resolved',
      data: { call_id: callId, decision, arguments: note },
    },
    toolResult,
    {
      runId,
      seq: 9,
      eventType: 'run.completed',
      data: {
        output:
          decision === 'approve' ? '已保存上海差旅费用核对笔记。' : '本次核对已结束，笔记未保存。',
      },
    },
  ]);
}
