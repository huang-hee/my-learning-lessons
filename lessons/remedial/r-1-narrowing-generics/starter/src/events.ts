// Agent 任务事件的类型与处理函数。事件名和字段与 projects/agent-core/spec 一致，这里只取其中 7 种。
// 起始版本：运行结果都对，但类型帮不上忙，到处要写 as。按课文「动手写」改成能让编译器检查的写法。

// region starter-data
export type EventType =
  | 'run.started'
  | 'message.delta'
  | 'tool.requested'
  | 'tool.completed'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled';

interface MessageDeltaData {
  message_id: string;
  delta: string;
}
interface ToolRequestedData {
  call_id: string;
  name: string;
  arguments: Record<string, unknown> | null;
  raw_arguments?: string;
}
interface ToolCompletedData {
  call_id: string;
  result: Record<string, unknown>;
}
interface RunCompletedData {
  output: string;
}
interface RunFailedData {
  error: { code: string; message: string; details?: Record<string, unknown> };
}
// endregion starter-data

// region starter-event
/** type 和 data 各自是一个联合，两者之间的对应关系没有写进类型 */
export interface AgentEvent {
  seq: number;
  run_id: string;
  at: string;
  type: EventType;
  data:
    | Record<string, never>
    | MessageDeltaData
    | ToolRequestedData
    | ToolCompletedData
    | RunCompletedData
    | RunFailedData;
}
// endregion starter-event

// region starter-terminal
/** 任务的终态事件：收到之后不会再有新事件 */
export function isTerminal(event: AgentEvent): boolean {
  return (
    event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled'
  );
}

/** 穷尽检查：所有情况都处理过时，传进来的值是 never；漏了一种，调用处就报类型错误 */
export function assertNever(value: never): never {
  throw new Error(`没有处理的事件：${JSON.stringify(value)}`);
}
// endregion starter-terminal

// region starter-summarize
/** 把一个事件写成一行说明 */
export function summarize(event: AgentEvent): string {
  switch (event.type) {
    case 'run.started':
      return '任务开始';
    case 'message.delta':
      return `文字：${(event.data as MessageDeltaData).delta}`;
    case 'tool.requested':
      return `请求工具 ${(event.data as ToolRequestedData).name}`;
    case 'tool.completed':
      return `工具 ${(event.data as ToolCompletedData).call_id} 完成`;
    case 'run.completed':
      return `任务完成：${(event.data as RunCompletedData).output}`;
    case 'run.failed':
      return `任务失败：${(event.data as RunFailedData).error.code}`;
    case 'run.cancelled':
      return '任务已取消';
  }
}
// endregion starter-summarize

// region starter-pick
/** 从事件列表里挑出某一种事件 */
export function pickEvents(events: readonly AgentEvent[], type: string): AgentEvent[] {
  return events.filter((event) => event.type === type);
}
// endregion starter-pick
