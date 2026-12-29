// Agent 服务的任务事件，字段与 projects/agent-core/spec 一致，和 1.9 用的是同一份约定。
// 这个文件是现成的，练习里不用改。

// region types
type ErrorDetail = { code: string; message: string };

type Payloads = {
  'run.started': Record<string, never>;
  'run.completed': { output: string; truncated?: boolean };
  'run.failed': { error: ErrorDetail };
  'run.cancelled': Record<string, never>;
  'message.delta': { message_id: string; delta: string };
  'message.completed': { message_id: string; content: string };
  'tool.requested': {
    call_id: string;
    name: string;
    arguments: object | null;
    raw_arguments?: string;
  };
  'tool.approval_required': { call_id: string; name: string; arguments: object };
  'tool.approval_resolved': {
    call_id: string;
    decision: 'approve' | 'reject';
    arguments: object;
  };
  'tool.completed': { call_id: string; result: object };
  'tool.failed': { call_id: string; error: ErrorDetail };
};

export type AgentEvent = {
  [Kind in keyof Payloads]: {
    seq: number;
    run_id: string;
    type: Kind;
    at: string;
    data: Payloads[Kind];
  };
}[keyof Payloads];
// endregion types
