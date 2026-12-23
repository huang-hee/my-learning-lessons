// 5.5 写的投影，一字未改：实时页和回放页用同一个。这个文件是现成的，练习里不用改。
// region imports
import type { AgentEvent } from './events.ts';
import { isTerminal, type RunTimeline, type TimelineLog, type ToolSpan } from './model.ts';
// endregion imports

// region empty
export function emptyLog(runId: string): TimelineLog {
  return {
    run: {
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
    },
    pending: new Map(),
  };
}
// endregion empty

// region apply-run
/** 应用一条序号正好接上的事件。只换掉变了的那一层，没变的工具行沿用原来的对象 */
function applyEvent(run: RunTimeline, event: AgentEvent): RunTimeline {
  const at = Date.parse(event.at);
  const next = { ...run, lastSeq: event.seq };
  switch (event.type) {
    case 'run.started':
      if (run.status !== 'queued') return ignore(next, event);
      return { ...next, status: 'running', startedAtMs: at };
    case 'run.completed':
      return { ...next, status: 'completed', output: event.data.output, endedAtMs: at };
    case 'run.failed':
      return { ...next, status: 'failed', error: event.data.error, endedAtMs: at };
    case 'run.cancelled':
      return { ...next, status: 'cancelled', endedAtMs: at };
    case 'tool.requested':
      // call_id 是工具行的身份，同一个标识不能有两行
      if (run.tools.some((item) => item.callId === event.data.call_id)) return ignore(next, event);
      return { ...next, tools: [...run.tools, newTool(event, at)] };
    case 'tool.approval_required':
    case 'tool.approval_resolved':
    case 'tool.completed':
    case 'tool.failed':
      return applyToolEvent(next, event, at);
    default:
      // 回复的文字不进时间线；不认识的事件类型同样只推进序号
      return next;
  }
}
// endregion apply-run

// region new-tool
function newTool(event: Extract<AgentEvent, { type: 'tool.requested' }>, at: number): ToolSpan {
  return {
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
  };
}
// endregion new-tool

// region tool-events
type ToolEvent = Extract<
  AgentEvent,
  { type: `tool.approval_${string}` | 'tool.completed' | 'tool.failed' }
>;

function applyToolEvent(run: RunTimeline, event: ToolEvent, at: number): RunTimeline {
  const tool = run.tools.find((item) => item.callId === event.data.call_id);
  const updated = tool && changeTool(tool, event, at);
  if (!updated) return ignore(run, event);
  const tools = run.tools.map((item) => (item === tool ? updated : item));
  const waiting = tools.some((item) => item.status === 'waiting_approval');
  return { ...run, tools, status: waiting ? 'waiting_approval' : 'running' };
}

/** 没有采用的事件不能悄悄丢掉。按序号排，先到后到记下来的结果才相同 */
function ignore(run: RunTimeline, event: AgentEvent): RunTimeline {
  const illegal = { seq: event.seq, type: event.type, status: run.status };
  const illegalEvents = [...run.illegalEvents, illegal].sort((left, right) => left.seq - right.seq);
  return { ...run, illegalEvents };
}
// endregion tool-events

// region change-tool
/** 返回改过的工具行；这次调用现在不该收到这种事件时返回 null */
function changeTool(tool: ToolSpan, event: ToolEvent, at: number): ToolSpan | null {
  switch (event.type) {
    case 'tool.completed':
      if (tool.status !== 'requested' && tool.status !== 'approved') return null;
      return { ...tool, status: 'completed', result: event.data.result, endedAtMs: at };
    case 'tool.failed':
      if (tool.endedAtMs !== null || tool.status === 'waiting_approval') return null;
      return { ...tool, status: 'failed', error: event.data.error, endedAtMs: at };
    default:
      return changeApproval(tool, event, at);
  }
}
// endregion change-tool

// region change-approval
type ApprovalEvent = Extract<AgentEvent, { type: `tool.approval_${string}` }>;

/** 确认请求在工具行下面加一段，决定只结束这一段：工具还要等自己的结果 */
function changeApproval(tool: ToolSpan, event: ApprovalEvent, at: number): ToolSpan | null {
  if (event.type === 'tool.approval_required') {
    if (tool.status !== 'requested') return null;
    const status = 'waiting_approval';
    const approval = { seq: event.seq, status, startedAtMs: at, endedAtMs: null } as const;
    return { ...tool, status, approvals: [...tool.approvals, approval] };
  }
  if (tool.status !== 'waiting_approval') return null;
  const status: 'approved' | 'rejected' =
    event.data.decision === 'approve' ? 'approved' : 'rejected';
  const approvals = tool.approvals.map((item) =>
    item.endedAtMs === null ? { ...item, status, endedAtMs: at } : item,
  );
  return { ...tool, status, arguments: event.data.arguments, approvals };
}
// endregion change-approval

// region receive
/** 收下一批事件，先到后到、重复的、别的任务的都可以混在里面 */
export function receive(log: TimelineLog, events: readonly AgentEvent[]): TimelineLog {
  const { runId, lastSeq, illegalEvents } = log.run;
  // 任务结束后来的事件不推进 lastSeq，补发时靠记录本身去重
  const recorded = new Set(illegalEvents.map((item) => item.seq));
  const pending = new Map(log.pending);
  for (const event of events) {
    if (event.run_id !== runId || event.seq <= lastSeq || recorded.has(event.seq)) continue;
    if (!pending.has(event.seq)) pending.set(event.seq, event);
  }
  if (pending.size === log.pending.size) return log;

  let run = log.run;
  let next = pending.get(run.lastSeq + 1);
  while (next && !isTerminal(run.status)) {
    pending.delete(next.seq);
    run = applyEvent(run, next);
    next = pending.get(run.lastSeq + 1);
  }
  if (!isTerminal(run.status)) return { run, pending: trim(pending) };
  // 终态是任务的最后一条事件：后面再来的一律不采用，只记下来
  for (const event of pending.values()) run = ignore(run, event);
  return { run, pending: new Map() };
}
// endregion receive

// region trim
/** 停在缺口前时，内存里最多留多少条 */
const MAX_PENDING = 1000;

/**
 * 留下最前面的和最后一条，中间的丢掉。补取会从 lastSeq 之后全部重发，丢掉的还会再来；
 * 最后一条留着，是为了在前面补上之后仍看得出后面有缺口。
 */
function trim(pending: Map<number, AgentEvent>): Map<number, AgentEvent> {
  if (pending.size <= MAX_PENDING) return pending;
  const sorted = [...pending].sort(([left], [right]) => left - right);
  return new Map([...sorted.slice(0, MAX_PENDING - 1), ...sorted.slice(-1)]);
}
// endregion trim

// region view
/** 给页面看的时间线：事件没说清楚的地方，在这里写明是「不知道」还是「中断了」 */
export function view({ run, pending }: TimelineLog): RunTimeline {
  const gap = pending.size === 0 ? null : missingRange(run.lastSeq, pending);
  if (gap === null && !isTerminal(run.status)) return run;
  return {
    ...run,
    gap,
    status: gap ? 'unknown' : run.status,
    tools: run.tools.map((tool) => settleTool(tool, run, gap !== null)),
  };
}

function missingRange(lastSeq: number, pending: TimelineLog['pending']) {
  let first = Infinity;
  for (const seq of pending.keys()) first = Math.min(first, seq);
  return { from: lastSeq + 1, to: first - 1 };
}

function settleTool(tool: ToolSpan, run: RunTimeline, hasGap: boolean): ToolSpan {
  if (tool.endedAtMs !== null) return tool;
  // 只有失败和取消能说明它不会再有结果；任务完成了却没有工具结果，只能说不知道
  const unknown = hasGap || run.status === 'completed';
  const endedAtMs = unknown ? null : run.endedAtMs;
  return {
    ...tool,
    status: unknown ? 'unknown' : 'interrupted',
    endedAtMs,
    approvals: tool.approvals.map((item) =>
      item.endedAtMs !== null
        ? item
        : { ...item, status: unknown ? 'unknown' : 'invalidated', endedAtMs },
    ),
  };
}
// endregion view

// region build
/** 从头投影一遍。和一批一批 receive 的结果必须相同 */
export function buildTimeline(runId: string, events: readonly AgentEvent[]): RunTimeline {
  return view(receive(emptyLog(runId), events));
}
// endregion build
