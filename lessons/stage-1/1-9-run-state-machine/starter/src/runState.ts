import type { AgentEvent, ErrorObject, RunStatus, ToolArguments } from './events.ts';

// region tool-types
/** 一条助手回复：message.delta 逐段拼接，message.completed 给出完整内容 */
export interface RunMessage {
  id: string;
  text: string;
  completed: boolean;
}

/**
 * 工具调用的进度：
 * requested 已请求（自动执行的工具这时正在执行）；waiting_approval 等用户确认；
 * approved 已批准、正在执行；rejected 已拒绝，随后会收到 tool.failed（tool_rejected）；
 * completed、failed 有了结果。
 */
export type ToolCallStatus =
  'requested' | 'waiting_approval' | 'approved' | 'rejected' | 'completed' | 'failed';

export interface ToolCall {
  callId: string;
  name: string;
  /** 参数；不是合法 JSON 时为 null。批准时改过的，换成最终执行的参数 */
  arguments: ToolArguments | null;
  /** 参数不是合法 JSON 时模型给出的原文 */
  rawArguments: string | null;
  status: ToolCallStatus;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
}

// endregion tool-types

// region state
/** 当前状态下不允许发生的事件：不应用，记下来方便排查 */
export interface IllegalEvent {
  seq: number;
  type: string;
  /** 收到它时任务所处的状态 */
  status: RunStatus;
}

export interface RunState {
  status: RunStatus;
  messages: RunMessage[];
  /** 按 tool.requested 到达的顺序排列 */
  toolCalls: ToolCall[];
  /** 已应用的最后一个事件序号；重连时作为 Last-Event-ID */
  lastSeq: number;
  /** run.completed 给出的最终回复 */
  output: string | null;
  /** run.failed 给出的错误 */
  error: ErrorObject | null;
  /** 序号出现缺口：中间漏了事件，要从头重新补齐 */
  needsResync: boolean;
  illegalEvents: IllegalEvent[];
}

/** 刚创建的任务：POST /v1/runs 返回 201 时的样子 */
export const initialRun: RunState = {
  status: 'queued',
  messages: [],
  toolCalls: [],
  lastSeq: 0,
  output: null,
  error: null,
  needsResync: false,
  illegalEvents: [],
};
// endregion state

/**
 * 起始版本：reduceRun 原样返回 state，几个判断函数都返回 false。
 * 按课文「动手写」实现：
 * 1. 把每种事件应用到状态上，不修改传入的 state；
 * 2. 按序号去掉重复的事件，发现缺口时标记 needsResync；
 * 3. 用状态迁移表挡住当前状态下不允许的事件，终态之后什么都不再生效；
 * 4. 写出 canSend、canCancel、canApprove。
 */
// region starter
export function reduceRun(state: RunState, event: AgentEvent): RunState {
  void event;
  return state;
}

export function canSend(state: RunState): boolean {
  void state;
  return false;
}

export function canCancel(state: RunState): boolean {
  void state;
  return false;
}

export function canApprove(state: RunState, callId: string): boolean {
  void state;
  void callId;
  return false;
}
// endregion starter
