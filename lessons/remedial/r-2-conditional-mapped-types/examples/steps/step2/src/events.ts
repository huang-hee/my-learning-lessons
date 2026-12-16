// R.1 写好的 Agent 任务事件类型，事件总线拿它做例子。事件名和字段与 projects/agent-core/spec 一致。

// region events
/** 每个事件都有的字段（事件信封） */
interface Envelope {
  seq: number;
  run_id: string;
  at: string;
}

export interface RunStarted extends Envelope {
  type: 'run.started';
  data: Record<string, never>;
}
export interface MessageDelta extends Envelope {
  type: 'message.delta';
  data: { message_id: string; delta: string };
}
export interface ToolRequested extends Envelope {
  type: 'tool.requested';
  data: {
    call_id: string;
    name: string;
    arguments: Record<string, unknown> | null;
    raw_arguments?: string;
  };
}
export interface ToolCompleted extends Envelope {
  type: 'tool.completed';
  data: { call_id: string; result: Record<string, unknown> };
}
export interface RunCompleted extends Envelope {
  type: 'run.completed';
  data: { output: string };
}
export interface RunFailed extends Envelope {
  type: 'run.failed';
  data: { error: { code: string; message: string; details?: Record<string, unknown> } };
}
export interface RunCancelled extends Envelope {
  type: 'run.cancelled';
  data: Record<string, never>;
}
// endregion events

// region union
export type AgentEvent =
  | RunStarted
  | MessageDelta
  | ToolRequested
  | ToolCompleted
  | RunCompleted
  | RunFailed
  | RunCancelled;

export type EventType = AgentEvent['type'];
// endregion union
