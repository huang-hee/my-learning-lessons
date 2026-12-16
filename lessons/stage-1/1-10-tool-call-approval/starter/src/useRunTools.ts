import type { AgentApi } from './agentApi.ts';
import type { ToolArguments } from './events.ts';

// region types
/** 一个工具调用的提交情况。工具本身执行到哪一步不在这里，看事件流（RunState.toolCalls） */
export interface ToolSubmission {
  /** 决定已经发出，还没收到响应 */
  pending: boolean;
  /** 给用户看的说明：参数不合法、已在别处处理、网络出错 */
  error: string | null;
  /** 422 时服务端指出的出错参数 */
  invalidFields: string[];
}

export const idleSubmission: ToolSubmission = { pending: false, error: null, invalidFields: [] };

export interface RunTools {
  submissionOf: (callId: string) => ToolSubmission;
  /** 批准；args 是改过的完整参数，没改时不传 */
  approve: (callId: string, args?: ToolArguments) => void;
  reject: (callId: string) => void;
}
// endregion types

/**
 * 起始版本：批准和拒绝什么也不做。按课文「动手写」实现提交、防重复提交和失败说明。
 */
export function useRunTools(runId: string | null, api: AgentApi): RunTools {
  void runId;
  void api;
  return {
    submissionOf: () => idleSubmission,
    approve: () => {},
    reject: () => {},
  };
}
