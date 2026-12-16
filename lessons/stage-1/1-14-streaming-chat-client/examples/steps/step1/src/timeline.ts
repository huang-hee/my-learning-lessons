import type { ErrorObject } from './events.ts';
import type { RunState, ToolCall } from './runState.ts';
import type { Message } from './sessionApi.ts';
import type { Turn } from './useChat.ts';

// region types
/** 对话记录里的一项。key 在这一项的整个生命周期里不变：虚拟列表靠它复用元素、记住高度 */
export type ChatItem =
  | {
      kind: 'user';
      key: string;
      text: string;
      /** 这个页面上发出的消息带着它的一轮；历史消息为 null */
      turn: Turn | null;
      /** 是最后一轮：只有它没发出去时能重试 */
      latest: boolean;
    }
  | { kind: 'assistant'; key: string; text: string; streaming: boolean }
  | {
      kind: 'tool';
      key: string;
      call: ToolCall;
      /** 属于当前这一轮：只有它的卡片能确认 */
      current: boolean;
      /** 任务已经结束：没有结果的调用不会再有结果了 */
      runEnded: boolean;
    }
  /** 历史里的工具结果：会话消息只有结果原文，没有参数和进度 */
  | { kind: 'tool-result'; key: string; name: string; content: string }
  /** 一轮没有正常完成：已停止，或者失败了 */
  | {
      kind: 'ended';
      key: string;
      status: 'cancelled' | 'failed';
      error: ErrorObject | null;
      input: string;
    };

export interface TimelineSource {
  history: readonly Message[];
  turns: readonly Turn[];
  /** 当前这一轮（最后一轮）的任务状态 */
  run: RunState;
}
// endregion types

// region history
function fromHistory(message: Message): ChatItem {
  if (message.role === 'user') {
    return { kind: 'user', key: message.id, text: message.content, turn: null, latest: false };
  }
  if (message.role === 'assistant') {
    // assistant 消息的 id 就是事件里的 message_id，和事件流里同一段回复的 key 一样
    return { kind: 'assistant', key: message.id, text: message.content, streaming: false };
  }
  return {
    kind: 'tool-result',
    key: message.id,
    name: message.tool_name ?? '工具',
    content: message.content,
  };
}
// endregion history

// region run-items
/**
 * 第 2 步：一个任务的回复和工具调用，按事件到达的先后排。
 * 回复是 assistant，工具调用是 tool；current 表示它属于当前这一轮，只有当前这一轮的卡片能确认
 */
function fromRun(run: RunState, current: boolean): ChatItem[] {
  void run;
  void current;
  return [];
}
// endregion run-items

// region build
/** 历史消息在前，这个页面上的各轮在后；每一轮是用户的消息，加上它的任务事件拼出来的内容 */
export function buildTimeline({ history, turns, run }: TimelineSource): ChatItem[] {
  const items = history.map(fromHistory);
  turns.forEach((turn, index) => {
    const current = index === turns.length - 1;
    items.push({ kind: 'user', key: `turn:${turn.key}`, text: turn.input, turn, latest: current });
    // 第 2 步：接着放这一轮任务的回复和工具调用（fromRun）。最后一轮的状态是 run，之前的各轮呢？
    // 第 4 步：这一轮停止了或者失败了，再放一项 ended
    if (current && turn.runId !== null) items.push(...fromRun(run, current));
  });
  return items;
}
// endregion build
