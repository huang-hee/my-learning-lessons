// 来自 1.11 的参考答案，原样带过来。
import { useEffect, useState } from 'react';
import {
  authHeaders,
  cancelRun,
  eventsUrl,
  readApiError,
  sameOriginApi,
  type AgentApi,
} from './agentApi.ts';
import type { AgentEvent } from './events.ts';
import { readEvents } from './readEvents.ts';
import { canSend, initialRun, reduceRun, type RunState } from './runState.ts';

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

// region backoff
/** 1 秒起步，每次翻倍，最多 30 秒；再乘上 0.5～1 的随机数，免得大量客户端同时重连 */
export function defaultRetryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 30_000) * (0.5 + Math.random() / 2);
}
// endregion backoff

const DEFAULT_IDLE_TIMEOUT_MS = 45_000;

// region helpers
/** 4xx 里只有请求超时和限流值得重试，其余重连多少次结果都一样 */
function isPermanent(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
// endregion helpers

// region idle
/** 每收到一片数据就重新计时；超过 idleTimeoutMs 没有新数据，就中断这次连接 */
function watchIdle(body: ReadableStream<Uint8Array>, timeoutMs: number, onIdle: () => void) {
  let timer = setTimeout(onIdle, timeoutMs);
  const touched = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        // 心跳 `: ping` 也是数据：解析器会丢掉它，但它说明连接还活着
        clearTimeout(timer);
        timer = setTimeout(onIdle, timeoutMs);
        controller.enqueue(chunk);
      },
    }),
  );
  return { body: touched, stop: () => clearTimeout(timer) };
}
// endregion idle

export function useRunEvents(runId: string | null, options: RunEventsOptions = {}): RunEvents {
  // region options
  // retryDelay 要传稳定的函数（定义在组件外，或用 useCallback 包一层）：它变了，连接会重建
  const { api = sameOriginApi, retryDelay = defaultRetryDelay } = options;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const { baseUrl, apiKey } = api;
  // endregion options
  // 状态和它属于哪个任务放在一起：换了任务，旧任务的状态自然作废
  const [entry, setEntry] = useState<{
    runId: string | null;
    run: RunState;
    connection: Connection;
  } | null>(null);

  // region effect-start
  useEffect(() => {
    if (runId === null) return;
    const id = runId;
    // 组件卸载、换任务时中断：只断开连接，不取消任务
    const unmounted = new AbortController();
    let run = initialRun;
    let connection: Connection = { status: 'connecting', reconnects: 0, error: null };
    const publish = () => setEntry({ runId: id, run, connection });
    // endregion effect-start

    // region open
    /** 发起一次连接：拿到能读的响应体，或者直接得出结论（ended 不用再连，retry 等一会儿再连） */
    async function open(
      signal: AbortSignal,
    ): Promise<ReadableStream<Uint8Array> | 'ended' | 'retry'> {
      const response = await fetch(eventsUrl({ baseUrl, apiKey }, id), {
        // 从最后应用的序号之后接着收；从头开始时不带
        headers: {
          ...authHeaders({ baseUrl, apiKey }),
          ...(run.lastSeq > 0 ? { 'Last-Event-ID': String(run.lastSeq) } : {}),
        },
        signal,
      });
      // 204：任务已经结束，游标之后没有事件了
      if (response.status === 204) return 'ended';
      if (response.ok && response.body !== null) return response.body;
      if (!isPermanent(response.status)) {
        await response.body?.cancel(); // 不读的响应体要取消，连接才能释放
        return 'retry';
      }
      const error = await readApiError(response);
      connection = {
        ...connection,
        status: 'failed',
        error: `${error.message}（${error.status}）`,
      };
      return 'ended';
    }
    // endregion open

    // region read
    /** 读一条连接，直到任务结束（ended）、连接断开（retry）或发现缺口（resync） */
    async function read(body: ReadableStream<Uint8Array>, abort: () => void) {
      const watched = watchIdle(body, idleTimeoutMs, abort);
      try {
        for await (const { data } of readEvents(watched.body)) {
          run = reduceRun(run, JSON.parse(data) as AgentEvent);
          if (run.needsResync) {
            // 中间漏了事件：丢掉拼到一半的状态，从头补齐
            run = initialRun;
            return 'resync';
          }
          publish();
          if (canSend(run)) return 'ended'; // 终态事件之后不会再有事件
        }
        return 'retry'; // 没等到终态事件，连接就结束了
      } finally {
        watched.stop();
      }
    }
    // endregion read

    // region connect-once
    async function connectOnce(): Promise<'ended' | 'retry' | 'resync'> {
      // 每次连接一个 AbortController：空闲超时只断开这一次连接；卸载时也要断开它
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      unmounted.signal.addEventListener('abort', abort);
      try {
        const opened = await open(attempt.signal);
        if (typeof opened === 'string') return opened;
        connection = { ...connection, status: 'open', error: null };
        publish();
        return await read(opened, abort);
      } catch {
        return 'retry'; // 断网、空闲超时；卸载导致的中断由调用方判断
      } finally {
        unmounted.signal.removeEventListener('abort', abort);
      }
    }
    // endregion connect-once

    // region reconnect
    void (async () => {
      let failures = 0;
      while (true) {
        const result = await connectOnce();
        if (unmounted.signal.aborted) return;
        if (result === 'ended') {
          if (connection.status !== 'failed') connection = { ...connection, status: 'closed' };
          publish();
          return;
        }
        // 这次连上过，退避从头算；一直连不上，等待时间越来越长
        if (connection.status === 'open') failures = 0;
        connection = { ...connection, status: 'retrying', reconnects: connection.reconnects + 1 };
        publish();
        if (result === 'retry') {
          await sleep(retryDelay(failures), unmounted.signal);
          failures += 1;
        }
        if (unmounted.signal.aborted) return;
      }
    })();
    // endregion reconnect

    // region effect-end
    return () => unmounted.abort();
  }, [runId, baseUrl, apiKey, retryDelay, idleTimeoutMs]);
  // endregion effect-end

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
