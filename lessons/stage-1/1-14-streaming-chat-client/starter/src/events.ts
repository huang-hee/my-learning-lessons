// 来自 1.9 的参考答案，原样带过来。
// Agent 服务的任务事件和任务对象，字段与 projects/agent-core/spec 一致。
// 这个文件是现成的，练习里不用改。

// region types
/** 任务的 6 种状态，后三种是终态 */
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface ErrorObject {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** 工具参数：一个 JSON 对象 */
export type ToolArguments = Record<string, unknown>;

/** 每个事件都有的信封：seq 从 1 开始连续递增，等于 SSE 的 id */
interface Envelope<Type extends string, Data> {
  seq: number;
  run_id: string;
  type: Type;
  /** 发生时间，UTC 的 ISO 8601 字符串 */
  at: string;
  data: Data;
}

/** 11 种任务事件，按 type 区分载荷 */
export type AgentEvent =
  | Envelope<'run.started', Record<string, never>>
  | Envelope<'message.delta', { message_id: string; delta: string }>
  | Envelope<'message.completed', { message_id: string; content: string }>
  | Envelope<
      'tool.requested',
      // 参数不是合法 JSON 时 arguments 为 null，原文在 raw_arguments
      { call_id: string; name: string; arguments: ToolArguments | null; raw_arguments?: string }
    >
  | Envelope<'tool.approval_required', { call_id: string; name: string; arguments: ToolArguments }>
  | Envelope<
      'tool.approval_resolved',
      // approve 时 arguments 是最终执行的参数（可能被用户改过），reject 时是原参数
      { call_id: string; decision: 'approve' | 'reject'; arguments: ToolArguments }
    >
  | Envelope<'tool.completed', { call_id: string; result: Record<string, unknown> }>
  | Envelope<'tool.failed', { call_id: string; error: { code: string; message: string } }>
  | Envelope<'run.completed', { output: string }>
  | Envelope<'run.failed', { error: ErrorObject }>
  | Envelope<'run.cancelled', Record<string, never>>;

export type AgentEventType = AgentEvent['type'];
// endregion types

/** 任务对象：GET /v1/runs/{run_id} 返回的 run */
export interface Run {
  id: string;
  session_id: string;
  status: RunStatus;
  input: string;
  output: string | null;
  error: ErrorObject | null;
  /** 已持久化的最后一个事件序号 */
  last_seq: number;
  steps: number;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}
