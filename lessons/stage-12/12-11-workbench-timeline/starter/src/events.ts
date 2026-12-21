export type Citation = { sourceId: string; title: string; excerpt: string };
export type Decision = 'approve' | 'reject';
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

type Payloads = {
  'run.started': Record<string, never>;
  'message.delta': { message_id: string; delta: string };
  'message.completed': { message_id: string; content: string };
  'tool.requested': { call_id: string; name: string; arguments: Record<string, unknown> | null };
  'tool.approval_required': { call_id: string; name: string; arguments: Record<string, unknown> };
  'tool.approval_resolved': {
    call_id: string;
    decision: Decision;
    arguments: Record<string, unknown>;
  };
  'tool.completed': { call_id: string; result: unknown };
  'tool.failed': { call_id: string; error: { code: string; message: string } };
  'run.completed': { output: string };
  'run.failed': { error: { code: string; message: string } };
  'run.cancelled': Record<string, never>;
};

export type RunEvent = {
  [Type in keyof Payloads]: {
    runId: string;
    seq: number;
    occurredAt?: string;
    eventType: Type;
    data: Payloads[Type];
  };
}[keyof Payloads];

export type RunLog = {
  runId: string;
  cursor: number;
  events: readonly RunEvent[];
  pending: ReadonlyMap<number, RunEvent>;
  sampleSources: ReadonlyMap<string, readonly Citation[]>;
};

export type Message = {
  id: string;
  text: string;
  citations: readonly Citation[];
};

export type Approval = { callId: string; name: string; arguments: Record<string, unknown> };

export type Timeline = {
  runId: string;
  status: RunStatus;
  events: readonly RunEvent[];
  messages: readonly Message[];
  approval: Approval | null;
  error: string | null;
  output: string | null;
};

export type Intent = 'cancel' | Decision;

export type Command =
  | { kind: 'cancel'; runId: string }
  | { kind: 'decide'; runId: string; callId: string; decision: Decision };
