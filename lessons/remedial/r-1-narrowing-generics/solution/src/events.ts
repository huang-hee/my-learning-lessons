// Agent 任务事件的类型与处理函数。事件名和字段与 projects/agent-core/spec 一致，这里只取其中 7 种。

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
// endregion events

// region events-more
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
// endregion events-more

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

// region terminal
export type TerminalEvent = RunCompleted | RunFailed | RunCancelled;

/** 任务的终态事件：收到之后不会再有新事件 */
export function isTerminal(event: AgentEvent): event is TerminalEvent {
  return (
    event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled'
  );
}
// endregion terminal

// region assert-never
/** 穷尽检查：所有情况都处理过时，传进来的值是 never；漏了一种，调用处就报类型错误 */
export function assertNever(value: never): never {
  throw new Error(`没有处理的事件：${JSON.stringify(value)}`);
}
// endregion assert-never

// region summarize
/** 把一个事件写成一行说明 */
export function summarize(event: AgentEvent): string {
  switch (event.type) {
    case 'run.started':
      return '任务开始';
    case 'message.delta':
      return `文字：${event.data.delta}`;
    case 'tool.requested':
      return `请求工具 ${event.data.name}`;
    case 'tool.completed':
      return `工具 ${event.data.call_id} 完成`;
    case 'run.completed':
      return `任务完成：${event.data.output}`;
    case 'run.failed':
      return `任务失败：${event.data.error.code}`;
    case 'run.cancelled':
      return '任务已取消';
    default:
      return assertNever(event);
  }
}
// endregion summarize

// region pick-events
/** 从事件列表里挑出某一种事件，返回值直接是那种事件的数组 */
export function pickEvents<K extends EventType>(
  events: readonly AgentEvent[],
  type: K,
): Extract<AgentEvent, { type: K }>[] {
  return events.filter((event): event is Extract<AgentEvent, { type: K }> => event.type === type);
}
// endregion pick-events
