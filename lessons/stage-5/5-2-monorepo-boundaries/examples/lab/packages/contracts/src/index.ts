export type RunEvent =
  | { seq: number; type: 'message.delta'; delta: string }
  | { seq: number; type: 'tool.approval_required'; callId: string }
  | { seq: number; type: 'run.completed' };
