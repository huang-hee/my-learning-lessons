import type { AgentEvent } from './events.ts';
import { isTerminal, type RunTimeline, type TimelineLog, type ToolSpan } from './model.ts';

// pending 在这份写法里存着收到过的事件，每次都从第 1 条重新算
export function emptyLog(runId: string): TimelineLog {
  return { run: project(runId, new Map(), []), pending: new Map() };
}

export function receive(log: TimelineLog, events: readonly AgentEvent[]): TimelineLog {
  const all = new Map(log.pending);
  for (const event of events) {
    if (event.run_id === log.run.runId && !all.has(event.seq)) all.set(event.seq, event);
  }
  const run = project(log.run.runId, all, log.run.tools);
  // 缺口后面的最多留 500 条：离缺口最近的和最后一条
  const later = run.gap ? [...all.keys()].filter((seq) => seq > run.lastSeq) : [];
  later.sort((a, b) => a - b);
  for (const seq of later.slice(499, -1)) all.delete(seq);
  return { run, pending: all };
}

export function view(log: TimelineLog): RunTimeline {
  return log.run;
}

export function buildTimeline(runId: string, events: readonly AgentEvent[]): RunTimeline {
  return view(receive(emptyLog(runId), events));
}

type Draft = { -readonly [Key in keyof ToolSpan]: ToolSpan[Key] };

function project(
  runId: string,
  all: ReadonlyMap<number, AgentEvent>,
  previous: readonly ToolSpan[],
): RunTimeline {
  const ordered = [...all.values()].sort((a, b) => a.seq - b.seq);
  const run = {
    runId,
    status: 'queued' as RunTimeline['status'],
    startedAtMs: null as number | null,
    endedAtMs: null as number | null,
    output: null as string | null,
    error: null as RunTimeline['error'],
    lastSeq: 0,
    gap: null as RunTimeline['gap'],
    illegalEvents: [] as { seq: number; type: string; status: RunTimeline['status'] }[],
  };
  const calls = new Map<string, Draft>();

  for (const event of ordered) {
    const ended = isTerminal(run.status);
    if (!ended && event.seq !== run.lastSeq + 1) {
      run.gap = { from: run.lastSeq + 1, to: event.seq - 1 };
      break;
    }
    if (!ended) run.lastSeq = event.seq;
    if (ended || !step(run, calls, event)) {
      run.illegalEvents.push({ seq: event.seq, type: event.type, status: run.status });
    }
  }

  const stopped = run.status === 'failed' || run.status === 'cancelled';
  const known = run.gap === null && !isTerminal(run.status);
  for (const call of calls.values()) {
    if (known || call.endedAtMs !== null) continue;
    const end = stopped && run.gap === null ? run.endedAtMs : null;
    call.status = end === null ? 'unknown' : 'interrupted';
    call.endedAtMs = end;
    call.approvals = call.approvals.map((item) =>
      item.endedAtMs === null
        ? { ...item, endedAtMs: end, status: end === null ? 'unknown' : 'invalidated' }
        : item,
    );
  }
  if (run.gap) run.status = 'unknown';

  const tools = [...calls.values()].map((call, index) => {
    const old = previous[index];
    return old && JSON.stringify(old) === JSON.stringify(call) ? old : call;
  });
  return { ...run, tools };
}

function step(
  run: {
    -readonly [
      Key in 'status' | 'startedAtMs' | 'endedAtMs' | 'output' | 'error'
    ]: RunTimeline[Key];
  },
  calls: Map<string, Draft>,
  event: AgentEvent,
): boolean {
  const at = Date.parse(event.at);
  if (event.type.startsWith('run.')) {
    if (event.type === 'run.started') {
      run.status = 'running';
      run.startedAtMs = at;
      return true;
    }
    run.endedAtMs = at;
    if (event.type === 'run.completed') {
      run.status = 'completed';
      run.output = event.data.output;
    } else if (event.type === 'run.failed') {
      run.status = 'failed';
      run.error = event.data.error;
    } else run.status = 'cancelled';
    return true;
  }
  if (event.type === 'tool.requested') {
    if (calls.has(event.data.call_id)) return false;
    calls.set(event.data.call_id, {
      callId: event.data.call_id,
      name: event.data.name,
      arguments: event.data.arguments,
      rawArguments: event.data.raw_arguments ?? null,
      status: 'requested',
      result: null,
      error: null,
      startedAtMs: at,
      endedAtMs: null,
      approvals: [],
    });
    return true;
  }
  if (!('call_id' in event.data)) return true;
  const call = calls.get(event.data.call_id);
  if (!call || call.endedAtMs !== null) return false;
  const waiting = call.status === 'waiting_approval';
  if (event.type === 'tool.approval_required' && !waiting) {
    call.status = 'waiting_approval';
    call.approvals = [
      ...call.approvals,
      { seq: event.seq, status: 'waiting_approval', startedAtMs: at, endedAtMs: null },
    ];
  } else if (event.type === 'tool.approval_resolved' && waiting) {
    const status = event.data.decision === 'approve' ? 'approved' : 'rejected';
    call.status = status;
    call.arguments = event.data.arguments;
    call.approvals = call.approvals.map((item) =>
      item.endedAtMs === null ? { ...item, status, endedAtMs: at } : item,
    );
  } else if (event.type === 'tool.completed' && !waiting) {
    call.status = 'completed';
    call.result = event.data.result;
    call.endedAtMs = at;
  } else if (event.type === 'tool.failed' && !waiting) {
    call.status = 'failed';
    call.error = event.data.error;
    call.endedAtMs = at;
  } else return false;
  const open = [...calls.values()].some((item) => item.status === 'waiting_approval');
  run.status = open ? 'waiting_approval' : 'running';
  return true;
}
