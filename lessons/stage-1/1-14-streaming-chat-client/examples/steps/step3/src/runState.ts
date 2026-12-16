// 来自 1.9 的参考答案。第 2 步在这里补上事件的先后顺序：搜「第 2 步」。
import type {
  AgentEvent,
  AgentEventType,
  ErrorObject,
  RunStatus,
  ToolArguments,
} from './events.ts';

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

// region timeline-types
/**
 * 第 2 步：时间线上的一项。messages 和 toolCalls 各自按到达顺序排，两者之间的先后却没有记下来；
 * timeline 按事件到达的先后记下每一段回复、每一次工具调用，界面照着它的顺序显示
 */
export type TimelineEntry = { kind: 'message'; id: string } | { kind: 'tool'; callId: string };
// endregion timeline-types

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
  /** 第 2 步：回复和工具调用按事件先后排成的一列 */
  timeline: TimelineEntry[];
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
  timeline: [],
  lastSeq: 0,
  output: null,
  error: null,
  needsResync: false,
  illegalEvents: [],
};
// endregion state

// region transitions
/**
 * 每种事件允许在哪些状态下发生。写成 Record 后，事件类型多一种、这里漏写，类型检查就会报错。
 * 终态不在任何一行里：任务结束后，什么事件都不再生效。
 */
const ALLOWED: Record<AgentEventType, readonly RunStatus[]> = {
  'run.started': ['queued'],
  'message.delta': ['running'],
  'message.completed': ['running'],
  'tool.requested': ['running'],
  'tool.approval_required': ['running'],
  'tool.approval_resolved': ['waiting_approval'],
  'tool.completed': ['running'],
  'tool.failed': ['running'],
  'run.completed': ['running'],
  'run.failed': ['queued', 'running', 'waiting_approval'],
  'run.cancelled': ['queued', 'running', 'waiting_approval'],
};
// endregion transitions

// region reduce
export function reduceRun(state: RunState, event: AgentEvent): RunState {
  // 重复投递：这个序号已经处理过
  if (event.seq <= state.lastSeq) return state;
  // 序号跳了：中间的事件没收到，接着应用会拼出错的内容，先标记，等调用方从头补齐
  if (event.seq !== state.lastSeq + 1) {
    return state.needsResync ? state : { ...state, needsResync: true };
  }

  // 数据来自网络，类型声明管不到运行时：不认识的事件类型只推进序号
  const allowed: readonly RunStatus[] | undefined = ALLOWED[event.type];
  if (allowed === undefined) return { ...state, lastSeq: event.seq };

  if (!allowed.includes(state.status)) {
    const illegal: IllegalEvent = { seq: event.seq, type: event.type, status: state.status };
    return { ...state, lastSeq: event.seq, illegalEvents: [...state.illegalEvents, illegal] };
  }
  return applyEvent({ ...state, lastSeq: event.seq }, event);
}
// endregion reduce

// region apply
/** 应用一个合法的事件。state 是新对象，但里面的数组还和旧的共用，改的时候要换成新数组。 */
function applyEvent(state: RunState, event: AgentEvent): RunState {
  switch (event.type) {
    case 'run.started':
      return { ...state, status: 'running' };
    case 'message.delta':
      return {
        ...state,
        messages: appendText(state.messages, event.data),
        timeline: addEntry(state.timeline, { kind: 'message', id: event.data.message_id }),
      };
    case 'message.completed':
      return {
        ...state,
        messages: completeMessage(state.messages, event.data),
        timeline: addEntry(state.timeline, { kind: 'message', id: event.data.message_id }),
      };
    case 'tool.requested':
      return {
        ...state,
        timeline: addEntry(state.timeline, { kind: 'tool', callId: event.data.call_id }),
        toolCalls: [
          ...state.toolCalls,
          {
            callId: event.data.call_id,
            name: event.data.name,
            arguments: event.data.arguments,
            rawArguments: event.data.raw_arguments ?? null,
            status: 'requested',
            result: null,
            error: null,
          },
        ],
      };
    case 'tool.approval_required':
      return {
        ...state,
        status: 'waiting_approval',
        toolCalls: updateTool(state.toolCalls, event.data.call_id, {
          status: 'waiting_approval',
        }),
      };
    // endregion apply
    // region apply-tools
    case 'tool.approval_resolved':
      return {
        ...state,
        status: 'running',
        toolCalls: updateTool(state.toolCalls, event.data.call_id, {
          status: event.data.decision === 'approve' ? 'approved' : 'rejected',
          arguments: event.data.arguments,
        }),
      };
    case 'tool.completed':
      return {
        ...state,
        toolCalls: updateTool(state.toolCalls, event.data.call_id, {
          status: 'completed',
          result: event.data.result,
        }),
      };
    case 'tool.failed':
      return {
        ...state,
        toolCalls: updateTool(state.toolCalls, event.data.call_id, {
          status: 'failed',
          error: event.data.error,
        }),
      };
    case 'run.completed':
      return { ...state, status: 'completed', output: event.data.output };
    case 'run.failed':
      return { ...state, status: 'failed', error: event.data.error };
    case 'run.cancelled':
      return { ...state, status: 'cancelled' };
  }
}
// endregion apply-tools

// region helpers
/** 第 2 步：第一次见到这段回复、这次工具调用时记到时间线末尾；已经记过的不动 */
function addEntry(timeline: TimelineEntry[], entry: TimelineEntry): TimelineEntry[] {
  const seen = timeline.some((item) =>
    item.kind === 'message'
      ? entry.kind === 'message' && item.id === entry.id
      : entry.kind === 'tool' && item.callId === entry.callId,
  );
  return seen ? timeline : [...timeline, entry];
}

function appendText(
  messages: RunMessage[],
  { message_id, delta }: { message_id: string; delta: string },
): RunMessage[] {
  if (!messages.some((message) => message.id === message_id)) {
    return [...messages, { id: message_id, text: delta, completed: false }];
  }
  return messages.map((message) =>
    message.id === message_id ? { ...message, text: message.text + delta } : message,
  );
}

function completeMessage(
  messages: RunMessage[],
  { message_id, content }: { message_id: string; content: string },
): RunMessage[] {
  // 以完整内容为准：即使中间漏拼了几段，这里也能纠正过来
  if (!messages.some((message) => message.id === message_id)) {
    return [...messages, { id: message_id, text: content, completed: true }];
  }
  return messages.map((message) =>
    message.id === message_id ? { ...message, text: content, completed: true } : message,
  );
}

function updateTool(toolCalls: ToolCall[], callId: string, change: Partial<ToolCall>): ToolCall[] {
  return toolCalls.map((call) => (call.callId === callId ? { ...call, ...change } : call));
}
// endregion helpers

// region guards
const TERMINAL: readonly RunStatus[] = ['completed', 'failed', 'cancelled'];

/** 能不能发起新任务：同一会话同一时间只能有一个未结束的任务 */
export function canSend(state: RunState): boolean {
  return TERMINAL.includes(state.status);
}

/** 能不能取消：任务还没结束 */
export function canCancel(state: RunState): boolean {
  return !TERMINAL.includes(state.status);
}

/** 能不能确认某个工具调用：任务在等确认，而且等的正是它 */
export function canApprove(state: RunState, callId: string): boolean {
  return (
    state.status === 'waiting_approval' &&
    state.toolCalls.some((call) => call.callId === callId && call.status === 'waiting_approval')
  );
}
// endregion guards
