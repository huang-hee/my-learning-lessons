// region imports
import type { AgentEvent } from './events.ts';
import { duration, type RunTimeline, type ToolSpan } from './model.ts';
// endregion imports

// region empty
export function emptyTimeline(id: string): RunTimeline {
  return {
    id,
    status: 'queued',
    startedAtMs: null,
    endedAtMs: null,
    durationMs: null,
    detail: null,
    tools: [],
  };
}
// endregion empty

// region ordered
function orderedEvents(runId: string, events: readonly AgentEvent[]): AgentEvent[] {
  const seen = new Set<number>();
  return events
    .filter((event) => {
      if (event.run_id !== runId || seen.has(event.seq)) return false;
      seen.add(event.seq);
      return true;
    })
    .sort((left, right) => left.seq - right.seq);
}
// endregion ordered

// region new-tool
function newTool(event: Extract<AgentEvent, { type: 'tool.requested' }>, at: number): ToolSpan {
  return {
    id: event.data.call_id,
    name: event.data.name,
    status: 'running',
    startedAtMs: at,
    endedAtMs: null,
    durationMs: null,
    detail: null,
    approvals: [],
  };
}
// endregion new-tool

// region tool-events
function applyToolEvent(event: AgentEvent, at: number, calls: Map<string, ToolSpan>): void {
  if (!('call_id' in event.data)) return;
  const id = event.data.call_id;
  if (event.type === 'tool.requested') {
    if (!calls.has(id)) calls.set(id, newTool(event, at));
    return;
  }
  const tool = calls.get(id);
  if (!tool || tool.endedAtMs !== null) return;

  if (event.type === 'tool.completed') {
    tool.status = 'completed';
    tool.endedAtMs = at;
    tool.detail = JSON.stringify(event.data.result);
  } else if (event.type === 'tool.failed') {
    tool.status = 'failed';
    tool.endedAtMs = at;
    tool.detail = event.data.error.message;
  } else {
    applyApproval(event, at, tool);
  }
}
// endregion tool-events

// region approvals
function applyApproval(event: AgentEvent, at: number, tool: ToolSpan): void {
  const pending = tool.approvals.at(-1);
  if (event.type === 'tool.approval_required' && pending?.status !== 'waiting') {
    tool.approvals.push({
      id: event.seq,
      status: 'waiting',
      startedAtMs: at,
      endedAtMs: null,
      durationMs: null,
    });
    tool.status = 'waiting';
  }
  if (event.type === 'tool.approval_resolved' && pending?.status === 'waiting') {
    pending.status = event.data.decision === 'approve' ? 'approved' : 'rejected';
    pending.endedAtMs = at;
    tool.status = 'running';
  }
}
// endregion approvals

// region run-events
function applyRunEvent(run: RunTimeline, event: AgentEvent, at: number): void {
  switch (event.type) {
    case 'run.started':
      run.status = 'running';
      run.startedAtMs = at;
      break;
    case 'run.completed':
      run.status = 'completed';
      run.detail = event.data.output;
      run.endedAtMs = at;
      break;
    case 'run.failed':
      run.status = 'failed';
      run.detail = event.data.error.message;
      run.endedAtMs = at;
      break;
    case 'run.cancelled':
      run.status = 'cancelled';
      run.endedAtMs = at;
      break;
  }
}
// endregion run-events

// region finish-tool
function finishTool(tool: ToolSpan, runEnd: number | null, nowMs: number): void {
  if (tool.endedAtMs === null && runEnd !== null) {
    tool.endedAtMs = runEnd;
    tool.status = 'interrupted';
  }
  tool.durationMs = duration(tool, nowMs);

  for (const approval of tool.approvals) {
    if (approval.endedAtMs === null && tool.endedAtMs !== null) {
      approval.endedAtMs = tool.endedAtMs;
      approval.status = 'interrupted';
    }
    approval.durationMs = duration(approval, nowMs);
  }
}
// endregion finish-tool

// region project
export function buildTimeline(
  runId: string,
  events: readonly AgentEvent[],
  nowMs: number,
): RunTimeline {
  const run = emptyTimeline(runId);
  const calls = new Map<string, ToolSpan>();
  for (const event of orderedEvents(runId, events)) {
    if (run.endedAtMs !== null) break;
    const at = Date.parse(event.at);
    applyRunEvent(run, event, at);
    applyToolEvent(event, at, calls);
  }
  run.tools = [...calls.values()];
  for (const tool of run.tools) finishTool(tool, run.endedAtMs, nowMs);
  if (run.status === 'running' && run.tools.some((tool) => tool.status === 'waiting')) {
    run.status = 'waiting';
  }
  run.durationMs = duration(run, nowMs);
  return run;
}
// endregion project
