import type { AgentEvent } from './events.ts';
import {
  isTerminal,
  type ApprovalStatus,
  type RunTimeline,
  type TimelineLog,
  type ToolSpan,
} from './model.ts';

type Kind = AgentEvent['type'];
type Of<K extends Kind> = Extract<AgentEvent, { type: K }>;
/** 返回 null 表示现在不该收到它 */
type Handlers = {
  [K in Kind]?: (run: RunTimeline, event: Of<K>, at: number) => RunTimeline | null;
};

const onTool =
  <K extends Kind>(
    accepts: readonly ToolSpan['status'][],
    change: (tool: ToolSpan, event: Of<K>, at: number) => Partial<ToolSpan>,
  ) =>
  (run: RunTimeline, event: Of<K>, at: number): RunTimeline | null => {
    const { call_id: id } = event.data as { call_id: string };
    const index = run.tools.findIndex((tool) => tool.callId === id);
    const tool = run.tools[index];
    if (!tool || !accepts.includes(tool.status)) return null;
    const tools = run.tools.with(index, { ...tool, ...change(tool, event, at) });
    const asking = tools.find((item) => item.status === 'waiting_approval');
    return { ...run, tools, status: asking ? 'waiting_approval' : 'running' };
  };

const closeApproval = (tool: ToolSpan, status: ApprovalStatus, endedAtMs: number | null) =>
  tool.approvals.map((item) => (item.endedAtMs === null ? { ...item, status, endedAtMs } : item));

const handlers: Handlers = {
  'run.started': (run, _event, at) =>
    run.status === 'queued' ? { ...run, status: 'running', startedAtMs: at } : null,
  'run.completed': (run, { data }, at) => ({
    ...run,
    status: 'completed',
    output: data.output,
    endedAtMs: at,
  }),
  'run.failed': (run, { data }, at) => ({
    ...run,
    status: 'failed',
    error: data.error,
    endedAtMs: at,
  }),
  'run.cancelled': (run, _event, at) => ({ ...run, status: 'cancelled', endedAtMs: at }),
  'tool.requested': (run, { data }, at) => {
    if (run.tools.some((tool) => tool.callId === data.call_id)) return null;
    const row: ToolSpan = {
      callId: data.call_id,
      name: data.name,
      arguments: data.arguments,
      rawArguments: data.raw_arguments ?? null,
      status: 'requested',
      result: null,
      error: null,
      startedAtMs: at,
      endedAtMs: null,
      approvals: [],
    };
    return { ...run, tools: run.tools.concat(row) };
  },
  'tool.approval_required': onTool<'tool.approval_required'>(['requested'], (tool, event, at) => ({
    status: 'waiting_approval',
    approvals: [
      ...tool.approvals,
      { seq: event.seq, status: 'waiting_approval', startedAtMs: at, endedAtMs: null },
    ],
  })),
  'tool.approval_resolved': onTool<'tool.approval_resolved'>(
    ['waiting_approval'],
    (tool, { data }, at) => {
      const status = data.decision === 'reject' ? 'rejected' : 'approved';
      return { status, arguments: data.arguments, approvals: closeApproval(tool, status, at) };
    },
  ),
  'tool.completed': onTool<'tool.completed'>(['requested', 'approved'], (_tool, { data }, at) => ({
    status: 'completed',
    result: data.result,
    endedAtMs: at,
  })),
  'tool.failed': onTool<'tool.failed'>(
    ['requested', 'approved', 'rejected'],
    (_tool, { data }, at) => ({ status: 'failed', error: data.error, endedAtMs: at }),
  ),
};

function advance(run: RunTimeline, event: AgentEvent): RunTimeline {
  const handler = handlers[event.type] as
    ((run: RunTimeline, event: AgentEvent, at: number) => RunTimeline | null) | undefined;
  const next = handler ? handler(run, event, Date.parse(event.at)) : run;
  if (next) return { ...next, lastSeq: event.seq };
  const illegal = { seq: event.seq, type: event.type, status: run.status };
  return { ...run, lastSeq: event.seq, illegalEvents: run.illegalEvents.concat(illegal) };
}

/** 任务结束之后的事件：插到该在的位置，已经记过的不再记 */
function recordLate(run: RunTimeline, event: AgentEvent): RunTimeline {
  const at = run.illegalEvents.findIndex((item) => item.seq >= event.seq);
  if (run.illegalEvents[at]?.seq === event.seq) return run;
  const illegal = { seq: event.seq, type: event.type, status: run.status };
  const place = at === -1 ? run.illegalEvents.length : at;
  return { ...run, illegalEvents: run.illegalEvents.toSpliced(place, 0, illegal) };
}

export function emptyLog(runId: string): TimelineLog {
  const run: RunTimeline = {
    runId,
    status: 'queued',
    startedAtMs: null,
    endedAtMs: null,
    output: null,
    error: null,
    tools: [],
    lastSeq: 0,
    gap: null,
    illegalEvents: [],
  };
  return { run, pending: new Map() };
}

/** 停在缺口前时最多留多少条 */
const LIMIT = 300;

export function receive(log: TimelineLog, events: readonly AgentEvent[]): TimelineLog {
  const own = events.filter((event) => event.run_id === log.run.runId);
  const queue = [...log.pending.values(), ...own].sort((a, b) => a.seq - b.seq);
  return queue.reduce<TimelineLog>(
    ({ run, pending }, event) => {
      if (event.seq <= run.lastSeq || pending.has(event.seq)) return { run, pending };
      if (isTerminal(run.status)) return { run: recordLate(run, event), pending };
      if (event.seq === run.lastSeq + 1) {
        return { run: advance(run, event), pending };
      }
      // 从小到大放进来的，满了就只换最后一条
      const kept = [...pending].slice(0, LIMIT - 1);
      return { run, pending: new Map(kept).set(event.seq, event) };
    },
    { run: log.run, pending: new Map() },
  );
}

export function view({ run, pending }: TimelineLog): RunTimeline {
  const [first] = [...pending.keys()].sort((a, b) => a - b);
  if (first !== undefined) {
    return {
      ...run,
      status: 'unknown',
      gap: { from: run.lastSeq + 1, to: first - 1 },
      tools: closeOpen(run, 'unknown', 'unknown', null),
    };
  }
  switch (run.status) {
    case 'completed':
      return { ...run, tools: closeOpen(run, 'unknown', 'unknown', null) };
    case 'failed':
    case 'cancelled':
      return { ...run, tools: closeOpen(run, 'interrupted', 'invalidated', run.endedAtMs) };
    default:
      return run;
  }
}

function closeOpen(
  run: RunTimeline,
  status: ToolSpan['status'],
  approval: ApprovalStatus,
  endedAtMs: number | null,
): ToolSpan[] {
  return run.tools.map((tool) =>
    tool.endedAtMs === null
      ? { ...tool, status, endedAtMs, approvals: closeApproval(tool, approval, endedAtMs) }
      : tool,
  );
}

export function buildTimeline(runId: string, events: readonly AgentEvent[]): RunTimeline {
  return view(receive(emptyLog(runId), events));
}
