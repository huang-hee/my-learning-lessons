export type RunStatus = 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
export type ToolStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'interrupted';
export type ApprovalStatus = 'waiting' | 'approved' | 'rejected' | 'interrupted';

export type Span = {
  startedAtMs: number | null;
  endedAtMs: number | null;
  durationMs: number | null;
};

export type ApprovalSpan = Span & {
  id: number;
  status: ApprovalStatus;
};

export type ToolSpan = Span & {
  id: string;
  name: string;
  status: ToolStatus;
  detail: string | null;
  approvals: ApprovalSpan[];
};

export type RunTimeline = Span & {
  id: string;
  status: RunStatus;
  detail: string | null;
  tools: ToolSpan[];
};

// region duration
export function duration(span: Span, nowMs: number): number | null {
  if (span.startedAtMs === null) return null;
  return Math.max(0, (span.endedAtMs ?? nowMs) - span.startedAtMs);
}
// endregion duration
