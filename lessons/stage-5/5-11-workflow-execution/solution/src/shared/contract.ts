// 页面和服务端共用的约定，字段和 4.16 的 graph.py 一样。时间都是 ISO 8601 的文字。

// #region run-types
/** 端口编号 → 这个端口上的数据，内容要能写成 JSON */
export type Values = { readonly [port: string]: unknown };
export type Problem = { code: string; message: string };

export type NodeStatus =
  | 'pending' // 还没轮到
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'skipped' // 没走到这个分支
  | 'cancelled';
export type RunStatus =
  'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

/** 一个步骤在这次运行里的情况 */
export type NodeRun = {
  status: NodeStatus;
  attempts: number;
  inputs: Values;
  outputs: Values;
  error: Problem | null;
  started_at: string | null;
  ended_at: string | null;
  reused: boolean; // 结果是从上一次运行带过来的
};

/** 一次运行。绑定一版定义，结束之后不再改变 */
export type Run = {
  id: string;
  workflow_id: string;
  workflow_version: number;
  input: Values;
  nodes: { readonly [id: string]: NodeRun };
  root_id: string; // 最早那次运行的编号，重试出来的都相同
  created_at: string;
  retry_of: string | null;
  status: RunStatus;
  output: { readonly [id: string]: Values } | null;
  error: Problem | null;
  ended_at: string | null;
  last_seq: number; // 状态已经算到了第几个事件
};
// #endregion run-types

// #region event-types
type NodeId = { node_id: string };

/** 事件类型 → data 里有什么 */
export type EventData = {
  'run.started': Pick<
    Run,
    'workflow_id' | 'workflow_version' | 'input' | 'root_id' | 'retry_of' | 'created_at'
  >;
  'node.started': NodeId & { inputs: Values; attempt: number };
  'node.retrying': NodeId & { error: Problem };
  /** 沿用上一次结果的，另有 inputs 和 reused */
  'node.completed': NodeId & { outputs: Values; inputs?: Values; reused?: true };
  'node.failed': NodeId & { error: Problem };
  'node.skipped': NodeId & { reused?: true };
  'node.cancelled': NodeId;
  'node.approval_required': NodeId & { inputs: Values };
  'node.approval_resolved': NodeId & { decision: 'approve' | 'reject'; outputs: Values };
  'run.completed': { output: { readonly [id: string]: Values } };
  'run.failed': { error: Problem };
  'run.cancelled': Record<string, never>;
};
export type EventType = keyof EventData;

type EventOf<Type extends EventType> = {
  seq: number; // 一次运行里从 1 开始，一个接一个
  run_id: string;
  type: Type;
  at: string;
  data: EventData[Type];
};
export type RunEvent = { [Type in EventType]: EventOf<Type> }[EventType];
export type NodeEvent = Extract<RunEvent, { type: `node.${string}` }>;
// #endregion event-types

/** 终态进入之后不再改变 */
export function isEnded(run: Pick<Run, 'status'>): boolean {
  return run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
}

export const blankNode: NodeRun = {
  status: 'pending',
  attempts: 0,
  inputs: {},
  outputs: {},
  error: null,
  started_at: null,
  ended_at: null,
  reused: false,
};

export function isNodeEvent(event: RunEvent): event is NodeEvent {
  return event.type.startsWith('node.');
}
