// 来自 1.10 的参考答案，原样带过来。
import { useRef, useState } from 'react';
import { AgentApiError, decideToolCall, type AgentApi, type Decision } from './agentApi.ts';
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

// region describe-failure
/** 提交失败时给用户看的说明。422 和 409 是两类不同的失败：前者可以改了再交，后者以服务端为准 */
function describeFailure(cause: unknown): ToolSubmission {
  if (cause instanceof AgentApiError) {
    if (cause.status === 422) {
      const fields = cause.fields.length > 0 ? `：${cause.fields.join('、')}` : '';
      return {
        pending: false,
        error: `参数不符合要求${fields}，改好后再批准`,
        invalidFields: cause.fields,
      };
    }
    if (cause.code === 'approval_conflict') {
      return {
        pending: false,
        error: '这个调用已经在别处处理过了，以卡片上的结果为准',
        invalidFields: [],
      };
    }
    if (cause.status === 409) {
      return {
        pending: false,
        error: '任务已经不在等这个确认（可能已取消或结束）',
        invalidFields: [],
      };
    }
    return {
      pending: false,
      error: `提交失败（${cause.status}）：${cause.message}`,
      invalidFields: [],
    };
  }
  return { pending: false, error: '网络出错，决定可能没有送达，请重试', invalidFields: [] };
}
// endregion describe-failure

// region hook
export function useRunTools(runId: string | null, api: AgentApi): RunTools {
  const [submissions, setSubmissions] = useState<Record<string, ToolSubmission>>({});
  // region in-flight
  // 正在提交的调用放在 ref 里：同一个事件里连着触发两次，第二次也能立刻看到第一次的标记
  const inFlight = useRef(new Set<string>());
  // endregion in-flight

  function update(callId: string, submission: ToolSubmission) {
    setSubmissions((current) => ({ ...current, [callId]: submission }));
  }

  // region decide
  async function decide(callId: string, decision: Decision) {
    if (runId === null || inFlight.current.has(callId)) return;
    inFlight.current.add(callId);
    update(callId, { pending: true, error: null, invalidFields: [] });
    try {
      await decideToolCall(api, runId, callId, decision);
      // 200 只说明决定记下了。卡片接下来显示什么，等事件流里的 tool.approval_resolved 和工具结果
      update(callId, idleSubmission);
    } catch (cause) {
      update(callId, describeFailure(cause));
    } finally {
      inFlight.current.delete(callId);
    }
  }
  // endregion decide

  return {
    submissionOf: (callId) => submissions[callId] ?? idleSubmission,
    approve: (callId, args) => {
      void decide(
        callId,
        args === undefined ? { decision: 'approve' } : { decision: 'approve', arguments: args },
      );
    },
    reject: (callId) => {
      void decide(callId, { decision: 'reject' });
    },
  };
}
// endregion hook
