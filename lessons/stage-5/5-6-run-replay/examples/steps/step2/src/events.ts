type Arguments = Readonly<Record<string, unknown>>;
type EventError = { code: string; message: string };

type Payloads = {
  'run.started': Record<string, never>;
  'message.delta': { message_id: string; delta: string };
  'message.completed': { message_id: string; content: string };
  'tool.requested': {
    call_id: string;
    name: string;
    arguments: Arguments | null;
    raw_arguments?: string;
  };
  'tool.approval_required': { call_id: string; name: string; arguments: Arguments };
  'tool.approval_resolved': {
    call_id: string;
    decision: 'approve' | 'reject';
    arguments: Arguments;
  };
  'tool.completed': { call_id: string; result: Readonly<Record<string, unknown>> };
  'tool.failed': { call_id: string; error: EventError };
  'run.completed': { output: string };
  'run.failed': { error: EventError };
  'run.cancelled': Record<string, never>;
};

export type RunEvent = {
  [Type in keyof Payloads]: {
    readonly seq: number;
    readonly run_id: string;
    readonly at: string;
    readonly type: Type;
    readonly data: Readonly<Payloads[Type]>;
  };
}[keyof Payloads];

export type ReplayEntry = { event: RunEvent; offsetMs: number };
