import { useEffect, useState } from 'react';
import { authHeaders, cancelRun, eventsUrl, sameOriginApi, type AgentApi } from './agentApi.ts';
import type { AgentEvent } from './events.ts';
import { readEvents } from './readEvents.ts';
import { initialRun, reduceRun, type RunState } from './runState.ts';

// region types
/**
 * 连接的状态，和任务的状态是两回事：连接断了任务照样在服务端执行，任务结束了连接才不再需要。
 * idle 还没有任务；connecting 第一次连接；open 正在接收；retrying 断线后等待或正在重连；
 * closed 任务已结束、不再需要连接；failed 遇到重连也解决不了的错误（如 401、404），不再重连。
 */
export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'retrying' | 'closed' | 'failed';

export interface Connection {
  status: ConnectionStatus;
  /** 一共重连了几次 */
  reconnects: number;
  /** status 为 failed 时给用户看的说明 */
  error: string | null;
}

export interface RunEventsOptions {
  /** 默认和页面同源，由开发服务器转发并补上密钥 */
  api?: AgentApi;
  /** 第 attempt 次重连（从 0 数起）之前等多久，单位毫秒；默认指数退避加随机抖动 */
  retryDelay?: (attempt: number) => number;
  /** 连续这么久没收到任何数据（事件和心跳都算），就当连接已经断了；默认 45 秒 */
  idleTimeoutMs?: number;
}

export interface RunEvents {
  run: RunState;
  connection: Connection;
  /** 停止任务：请服务端取消，不是断开连接 */
  cancel: () => Promise<void>;
}
// endregion types

/**
 * 起始版本：只连一次，断线后不重连，停止按钮什么也不做。按课文「动手写」改成：
 * 1. 停止时调用取消接口；
 * 2. 断线后按退避重连，带上 Last-Event-ID；任务结束或收到 204 后不再重连，401、404 不重试；
 * 3. 序号有缺口时从头补齐；长时间收不到任何数据时主动重连。
 */
export function useRunEvents(runId: string | null, options: RunEventsOptions = {}): RunEvents {
  const { api = sameOriginApi } = options;
  const { baseUrl, apiKey } = api;
  // 状态和它属于哪个任务放在一起：换了任务，旧任务的状态自然作废
  const [entry, setEntry] = useState<{
    runId: string | null;
    run: RunState;
    connection: Connection;
  } | null>(null);

  // region starter-effect
  useEffect(() => {
    if (runId === null) return;
    const id = runId;
    // 组件卸载、换任务时中断
    const unmounted = new AbortController();
    let run = initialRun;
    let connection: Connection = { status: 'connecting', reconnects: 0, error: null };
    const publish = () => setEntry({ runId: id, run, connection });

    void (async () => {
      try {
        const response = await fetch(eventsUrl({ baseUrl, apiKey }, id), {
          headers: authHeaders({ baseUrl, apiKey }),
          signal: unmounted.signal,
        });
        if (!response.ok || response.body === null) {
          connection = { ...connection, status: 'failed', error: `服务返回 ${response.status}` };
          publish();
          return;
        }
        connection = { ...connection, status: 'open' };
        publish();
        for await (const { data } of readEvents(response.body)) {
          run = reduceRun(run, JSON.parse(data) as AgentEvent);
          publish();
        }
        connection = { ...connection, status: 'closed' };
        publish();
      } catch {
        if (unmounted.signal.aborted) return;
        connection = { ...connection, status: 'failed', error: '连接断开了' };
        publish();
      }
    })();

    return () => unmounted.abort();
  }, [runId, baseUrl, apiKey]);
  // endregion starter-effect

  // region cancel
  async function cancel() {
    if (runId === null) return;
    // 只请服务端取消；连接保持着，等 run.cancelled 事件把状态带回来
    await cancelRun({ baseUrl, apiKey }, runId);
  }
  // endregion cancel

  if (entry === null || entry.runId !== runId) {
    const status = runId === null ? 'idle' : 'connecting';
    return { run: initialRun, connection: { status, reconnects: 0, error: null }, cancel };
  }
  return { run: entry.run, connection: entry.connection, cancel };
}
