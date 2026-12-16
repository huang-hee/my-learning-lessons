import { useState } from 'react';
import { AgentApiError, sameOriginApi, type AgentApi } from './agentApi.ts';
import { canCancel, type RunState } from './runState.ts';
import type { Message } from './sessionApi.ts';
import { useRunEvents, type Connection } from './useRunEvents.ts';
import { useRunTools, type RunTools } from './useRunTools.ts';

// region types
/** 一轮对话：用户发出的一条消息，以及为它创建的任务 */
export interface Turn {
  /** 本地生成，消息一发出就有，任务 id 还没回来时也能当 key 用 */
  key: string;
  input: string;
  /** 这一轮的每次重试都带同一个键；下一轮换新的 */
  idempotencyKey: string;
  /** 任务 id；发起任务的请求还没成功时为 null */
  runId: string | null;
  /** 发起任务的请求：sending 进行中，failed 失败了、可以重试，sent 任务已建好 */
  delivery: 'sending' | 'failed' | 'sent';
  /** delivery 为 failed 时给用户看的原因 */
  deliveryError: string | null;
  /** 不再是最后一轮时，冻结下来的任务状态：事件流只连着最后一轮 */
  final: RunState | null;
}

export interface Chat {
  /** 刷新后从会话消息接口读到的、最后一轮之前的对话 */
  history: Message[];
  /** 这个页面上的各轮，最后一轮是当前这一轮 */
  turns: Turn[];
  /** 当前这一轮的任务状态，来自事件流 */
  run: RunState;
  /** 事件流连接的状态，和任务状态是两回事 */
  connection: Connection;
  /** 当前任务的工具确认 */
  tools: RunTools;
  /** 刷新后正在读取之前的对话 */
  restoring: boolean;
  /** 给用户看的错误：恢复对话失败、停止失败 */
  notice: string | null;
  canSend: boolean;
  canStop: boolean;
  /** 发出一条消息；没发出（空白、上一轮还没结束）时返回 false，输入框里的字要留着 */
  send: (input: string) => boolean;
  /** 重试最后一轮没发出去的消息 */
  retry: () => void;
  stop: () => void;
}
// endregion types

// region storage
// 刷新以后只靠会话 id 恢复：历史从会话消息接口读，最后一个任务从它的事件流补齐。
// 用 sessionStorage：同一个标签页刷新后还在，另开的标签页各是各的会话
const STORAGE_KEY = 'lesson-1.14:session-id';

export function loadSessionId(): string | null {
  return sessionStorage.getItem(STORAGE_KEY);
}

export function saveSessionId(sessionId: string | null) {
  if (sessionId === null) sessionStorage.removeItem(STORAGE_KEY);
  else sessionStorage.setItem(STORAGE_KEY, sessionId);
}
// endregion storage

/** 发起任务失败时给用户看的原因 */
export function describeDelivery(cause: unknown): string {
  return cause instanceof AgentApiError
    ? `${cause.message}（${cause.status}）`
    : '网络出错，消息没有发出去';
}

export function useChat(api: AgentApi = sameOriginApi): Chat {
  const { baseUrl, apiKey } = api;
  const [sessionId] = useState<string | null>(loadSessionId);
  // 第 5 步：刷新后要恢复的会话。现在不恢复：有记下的会话时只给出提示
  const [restoringId] = useState<string | null>(null);
  const [history] = useState<Message[]>([]);
  const [turns] = useState<Turn[]>([]);
  const [notice, setNotice] = useState<string | null>(() =>
    sessionId === null
      ? null
      : '第 5 步还没完成：刷新后的恢复要在 src/useChat.ts 的 useChat 里，用记下的会话 id 读回之前的对话',
  );

  // region current
  const last = turns.at(-1);
  const runId = last?.runId ?? null;
  const { run, connection } = useRunEvents(runId, { api: { baseUrl, apiKey } });
  const tools = useRunTools(runId, { baseUrl, apiKey });
  // endregion current

  // 第 1 步：什么时候能发——没有在恢复、没有请求在路上、上一轮没发出去或者它的任务已经结束
  const canSend = true;
  const canStop = runId !== null && canCancel(run);

  // 第 1 步：发起任务。发起任务的请求用 sessionApi.ts 的 startRun；
  // 会话 id 用上面的 saveSessionId 记下来，失败原因用 describeDelivery 写给用户看
  function send(): boolean {
    setNotice('第 1 步还没完成：在 src/useChat.ts 的 send 里发起任务');
    return false;
  }

  function retry() {
    setNotice('第 1 步还没完成：在 src/useChat.ts 的 retry 里重发最后一轮');
  }

  function stop() {
    setNotice('第 4 步还没完成：在 src/useChat.ts 的 stop 里取消当前任务');
  }

  return {
    history,
    turns,
    run,
    connection,
    tools,
    restoring: restoringId !== null,
    notice,
    canSend,
    canStop,
    send,
    retry,
    stop,
  };
}
