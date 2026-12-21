import type { Citation, Command, Intent, RunEvent, RunLog, Timeline } from './events.ts';

export function emptyLog(
  runId: string,
  sampleSources: ReadonlyMap<string, readonly Citation[]> = new Map(),
): RunLog {
  return { runId, cursor: 0, events: [], pending: new Map(), sampleSources };
}

// region 合并事件
export function receive(log: RunLog, incoming: readonly RunEvent[]): RunLog {
  return {
    ...log,
    events: [...log.events, ...incoming],
    cursor: incoming.at(-1)?.seq ?? log.cursor,
  };
}
// endregion 合并事件

// region 投影时间线
export function projectTimeline(log: RunLog, _through = log.cursor): Timeline {
  void _through;
  return {
    runId: log.runId,
    status: 'queued',
    events: log.events,
    messages: [],
    approval: null,
    error: null,
    output: null,
  };
}
// endregion 投影时间线

// region 构造命令
export function commandFor(view: Timeline, intent: Intent, _replaying: boolean): Command | null {
  void _replaying;
  if (intent === 'cancel') return { kind: 'cancel', runId: view.runId };
  if (view.approval === null) return null;
  return { kind: 'decide', runId: view.runId, callId: view.approval.callId, decision: intent };
}
// endregion 构造命令

// region 读取历史
export function historyQuery(log: RunLog): { runId: string; after: number } {
  return { runId: log.runId, after: 0 };
}
// endregion 读取历史
