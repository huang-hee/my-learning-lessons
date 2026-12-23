import type { Citation, Command, Intent, Message, RunEvent, RunLog, Timeline } from './events.ts';

export function emptyLog(
  runId: string,
  sampleSources: ReadonlyMap<string, readonly Citation[]> = new Map(),
): RunLog {
  return { runId, cursor: 0, events: [], pending: new Map(), sampleSources };
}

// region 合并事件
export function receive(log: RunLog, incoming: readonly RunEvent[]): RunLog {
  const pending = new Map(log.pending);
  for (const event of incoming) {
    if (event.runId === log.runId && event.seq > log.cursor && !pending.has(event.seq)) {
      pending.set(event.seq, event);
    }
  }

  const events = [...log.events];
  let cursor = log.cursor;
  let next = pending.get(cursor + 1);
  while (next !== undefined) {
    cursor = next.seq;
    events.push(next);
    pending.delete(cursor);
    next = pending.get(cursor + 1);
  }

  return { ...log, events, cursor, pending };
}
// endregion 合并事件

// region 归并消息
function updateMessage(
  messages: Map<string, Message>,
  event: RunEvent,
  sampleSources: RunLog['sampleSources'],
): void {
  if (event.eventType === 'message.delta') {
    const { message_id: id, delta } = event.data;
    const previous = messages.get(id);
    messages.set(id, { id, text: (previous?.text ?? '') + delta, citations: [] });
  } else if (event.eventType === 'message.completed') {
    const { message_id: id, content } = event.data;
    messages.set(id, { id, text: content, citations: sampleSources.get(id) ?? [] });
  }
}
// endregion 归并消息

// region 归并状态
function updateRun(view: Timeline, event: RunEvent): void {
  switch (event.eventType) {
    case 'run.started':
      view.status = 'running';
      break;
    case 'tool.approval_required': {
      view.status = 'waiting_approval';
      const { call_id: callId, name, arguments: args } = event.data;
      view.approval = { callId, name, arguments: args };
      break;
    }
    case 'tool.approval_resolved':
      if (view.approval?.callId === event.data.call_id) {
        view.status = 'running';
        view.approval = null;
      }
      break;
    case 'run.completed':
      view.status = 'completed';
      view.output = event.data.output;
      view.approval = null;
      break;
    case 'run.failed':
      view.status = 'failed';
      view.error = event.data.error.message;
      view.approval = null;
      break;
    case 'run.cancelled':
      view.status = 'cancelled';
      view.approval = null;
      break;
  }
}
// endregion 归并状态

// region 投影时间线
export function projectTimeline(log: RunLog, through = log.cursor): Timeline {
  const view: Timeline = {
    runId: log.runId,
    status: 'queued',
    events: log.events.filter(({ seq }) => seq <= through),
    messages: [],
    approval: null,
    error: null,
    output: null,
  };
  const messages = new Map<string, Message>();
  for (const event of view.events) {
    // 终态不可逆，迟到的事件不再改变结论。
    if (['completed', 'failed', 'cancelled'].includes(view.status)) break;
    updateMessage(messages, event, log.sampleSources);
    updateRun(view, event);
  }
  return { ...view, messages: [...messages.values()] };
}
// endregion 投影时间线

// region 构造命令
export function commandFor(view: Timeline, intent: Intent, replaying: boolean): Command | null {
  if (replaying) return null;
  if (intent === 'cancel') {
    const open =
      view.status === 'queued' || view.status === 'running' || view.status === 'waiting_approval';
    return open ? { kind: 'cancel', runId: view.runId } : null;
  }
  if (view.status !== 'waiting_approval' || view.approval === null) return null;
  return { kind: 'decide', runId: view.runId, callId: view.approval.callId, decision: intent };
}
// endregion 构造命令

// region 读取历史
export function historyQuery(log: RunLog): { runId: string; after: number } {
  return { runId: log.runId, after: log.cursor };
}
// endregion 读取历史
