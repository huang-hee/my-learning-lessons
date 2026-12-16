import { useEffect, useRef, useState } from 'react';
import { AgentApiError, sameOriginApi, type AgentApi } from './agentApi.ts';
import { canCancel, canSend as runCanSend, type RunState } from './runState.ts';
import { listMessages, startRun, type Message } from './sessionApi.ts';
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

export function describeDelivery(cause: unknown): string {
  return cause instanceof AgentApiError
    ? `${cause.message}（${cause.status}）`
    : '网络出错，消息没有发出去';
}

export function useChat(api: AgentApi = sameOriginApi): Chat {
  const { baseUrl, apiKey } = api;
  const [sessionId, setSessionId] = useState<string | null>(loadSessionId);
  // 正在恢复的会话；为 null 时不用恢复或者已经恢复完
  const [restoringId, setRestoringId] = useState<string | null>(sessionId);
  const [history, setHistory] = useState<Message[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  // 发起任务的请求是否在路上。放 ref：同一个事件里连点两次，第二次也能立刻看到
  const creating = useRef(false);

  // region current
  const last = turns.at(-1);
  const runId = last?.runId ?? null;
  const { run, connection, cancel } = useRunEvents(runId, { api: { baseUrl, apiKey } });
  const tools = useRunTools(runId, { baseUrl, apiKey });
  // endregion current

  // region can-send
  const canSend =
    restoringId === null &&
    (last === undefined ||
      last.delivery === 'failed' ||
      (last.delivery === 'sent' && runCanSend(run)));
  const canStop = runId !== null && canCancel(run);
  // endregion can-send

  // region restore
  useEffect(() => {
    if (restoringId === null) return;
    const controller = new AbortController();
    listMessages({ baseUrl, apiKey }, restoringId, controller.signal).then(
      (messages) => {
        // 最后一条消息属于最后一个任务：它从事件流从头补齐，其余的按消息显示，两边不重复
        const lastRunId = messages.at(-1)?.run_id;
        const input = messages.find((message) => message.run_id === lastRunId)?.content ?? '';
        setHistory(messages.filter((message) => message.run_id !== lastRunId));
        setTurns(
          lastRunId === undefined
            ? []
            : [
                {
                  key: lastRunId,
                  input,
                  idempotencyKey: '',
                  runId: lastRunId,
                  delivery: 'sent',
                  deliveryError: null,
                  final: null,
                },
              ],
        );
        setRestoringId(null);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof AgentApiError && cause.status === 404) {
          // 会话已经不在了（过期、换了服务）：清掉本地记录，下一条消息开一个新会话
          saveSessionId(null);
          setSessionId(null);
        } else {
          setNotice('没能读取之前的对话，刷新页面再试一次');
        }
        setRestoringId(null);
      },
    );
    return () => controller.abort();
  }, [restoringId, baseUrl, apiKey]);
  // endregion restore

  // region deliver
  function update(key: string, change: Partial<Turn>) {
    setTurns((current) =>
      current.map((turn) => (turn.key === key ? { ...turn, ...change } : turn)),
    );
  }

  async function deliver(turn: Turn, session: string | null) {
    creating.current = true;
    try {
      const created = await startRun(
        { baseUrl, apiKey },
        { input: turn.input, sessionId: session, idempotencyKey: turn.idempotencyKey },
      );
      saveSessionId(created.session_id);
      setSessionId(created.session_id);
      update(turn.key, { runId: created.id, delivery: 'sent', deliveryError: null });
    } catch (cause) {
      update(turn.key, { delivery: 'failed', deliveryError: describeDelivery(cause) });
    } finally {
      creating.current = false;
    }
  }
  // endregion deliver

  // region send
  function send(text: string): boolean {
    const input = text.trim();
    if (input === '' || !canSend || creating.current) return false;
    const turn: Turn = {
      key: crypto.randomUUID(),
      input,
      idempotencyKey: crypto.randomUUID(),
      runId: null,
      delivery: 'sending',
      deliveryError: null,
      final: null,
    };
    setNotice(null);
    setTurns((current) => [
      // 上一轮的任务状态冻结下来：事件流马上要换到新任务上，旧的状态不会再有人更新
      ...current.map((item) =>
        item === last && item.runId !== null ? { ...item, final: run } : item,
      ),
      turn,
    ]);
    void deliver(turn, sessionId);
    return true;
  }

  function retry() {
    if (last?.delivery !== 'failed' || creating.current) return;
    update(last.key, { delivery: 'sending', deliveryError: null });
    // 同一个幂等键：上次的请求可能已经建好了任务、只是响应丢了，服务端会把那个任务还回来
    void deliver(last, sessionId);
  }
  // endregion send

  // region stop
  function stop() {
    if (!canStop) return;
    setNotice(null);
    // 只请服务端取消；界面等 run.cancelled 事件再变成「已停止」
    cancel().catch(() => setNotice('停止没有成功，可能是网络断开了，请再试一次'));
  }
  // endregion stop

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
