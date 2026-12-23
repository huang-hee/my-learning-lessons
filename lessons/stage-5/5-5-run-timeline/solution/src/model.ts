// 时间线的状态。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';

// region statuses
/** 任务状态，和 1.9、agent-core 规格相同 */
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

/** 工具调用的状态，和 1.9 相同 */
export type ToolCallStatus =
  'requested' | 'waiting_approval' | 'approved' | 'rejected' | 'completed' | 'failed';

/**
 * 事件里没有、由 view 推出来的说法：
 * unknown 事件不全，说不准现在怎样；
 * interrupted 任务失败或取消了，这次调用没有留下结果；
 * invalidated 还没有决定任务就结束了，这次确认作废。
 */
export type ToolStatus = ToolCallStatus | 'interrupted' | 'unknown';
export type ApprovalStatus =
  'waiting_approval' | 'approved' | 'rejected' | 'invalidated' | 'unknown';
// endregion statuses

// region spans
/** 一段时间。endedAtMs 为 null 表示还没有收到结束它的事件 */
export type Span = { startedAtMs: number | null; endedAtMs: number | null };

export type ApprovalSpan = Span & {
  /** tool.approval_required 的 seq，用作列表键 */
  seq: number;
  status: ApprovalStatus;
};

export type ToolSpan = Span & {
  callId: string;
  name: string;
  arguments: object | null;
  /** 参数不是合法 JSON 时模型给出的原文 */
  rawArguments: string | null;
  status: ToolStatus;
  result: object | null;
  error: { code: string; message: string } | null;
  approvals: readonly ApprovalSpan[];
};
// endregion spans

// region run
/** 没有采用的事件：任务已经结束，或者这次调用不该收到它。记下来方便排查 */
export type IllegalEvent = { seq: number; type: string; status: RunStatus | 'unknown' };

export type RunTimeline = Span & {
  runId: string;
  status: RunStatus | 'unknown';
  output: string | null;
  error: { code: string; message: string } | null;
  tools: readonly ToolSpan[];
  /** 已应用的最后一个序号，重连时作为 Last-Event-ID */
  lastSeq: number;
  /** 还没收到的序号范围，补齐之前后面的事件都不应用 */
  gap: { from: number; to: number } | null;
  illegalEvents: readonly IllegalEvent[];
};

/** 一个任务收到的全部东西：已经应用的，和排在缺口后面等着的 */
export type TimelineLog = {
  run: RunTimeline;
  pending: ReadonlyMap<number, AgentEvent>;
};
// endregion run

export function isTerminal(status: RunTimeline['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

// region elapsed
/** 这一段到 nowMs 为止经过了多久。没有起点、或者说不准有没有结束时，返回 null */
export function elapsed(span: Span & { status: string }, nowMs: number): number | null {
  if (span.startedAtMs === null || span.status === 'unknown') return null;
  return Math.max(0, (span.endedAtMs ?? nowMs) - span.startedAtMs);
}
// endregion elapsed

// region placement
/** 瀑布图里横条的位置，单位毫秒：从任务开始往后多远、有多长。比例交给 CSS 算 */
export function placement(
  span: Span & { status: string },
  runStartedAtMs: number | null,
  nowMs: number,
): { from: number; length: number } | null {
  const length = elapsed(span, nowMs);
  if (length === null || span.startedAtMs === null || runStartedAtMs === null) return null;
  return { from: Math.max(0, span.startedAtMs - runStartedAtMs), length };
}
// endregion placement
