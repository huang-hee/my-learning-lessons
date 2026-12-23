import type { Stage12RequestContext } from '@mll/contracts';
import { AgentError, type AgentClient } from './agent.ts';
import { BffError } from './errors.ts';
import {
  parseAgentSnapshot,
  type PendingRun,
  type Reservation,
  type RunRecord,
  type Store,
} from './store.ts';

const RECOVERY_INTERVAL_MS = 2_000;
const RECOVERY_CONCURRENCY = 4;
const MAX_RECOVERY_BACKOFF_MS = 60_000;

export type RunRequest =
  | { input: string; projectId?: string }
  | { knowledgeKey: string; resolveInput: () => Promise<string> };

interface CreatedRun {
  run: RunRecord;
  created: boolean;
  replayed: boolean;
}

/** 请求超时后上游可能已经创建运行。只有明确拒绝才能确定没有创建。 */
function rejected(error: unknown): boolean {
  return error instanceof AgentError && error.status < 500 && !error.retryable;
}

/**
 * 创建运行要跨两个系统：先记录意向，再请求上游，最后记录结果。
 * 上游响应丢失时意向保留在库里，由后台或下一次提交用原键重放，不要求客户端还记得原键。
 */
export function createRunCreations({
  store,
  agent,
  onStored,
  intervalMs = RECOVERY_INTERVAL_MS,
}: {
  store: Store;
  agent: AgentClient;
  onStored: (sessionId: string, runId: string) => void;
  intervalMs?: number;
}) {
  const queues = new Map<string, Promise<void>>();
  const retries = new Map<string, { attempts: number; nextAt: number }>();
  let timer: NodeJS.Timeout | undefined;
  let closing = false;

  // 上游创建要等待网络。按会话排队，其他会话可以独立执行。
  function enqueue<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
    const operation = (queues.get(sessionId) ?? Promise.resolve()).then(work);
    const finished = operation.then(
      () => undefined,
      () => undefined,
    );
    queues.set(sessionId, finished);
    return operation.finally(() => {
      if (queues.get(sessionId) === finished) queues.delete(sessionId);
    });
  }

  async function submit(
    context: Stage12RequestContext,
    reservation: Reservation,
    key: string,
  ): Promise<CreatedRun> {
    let created;
    try {
      created = await agent.createRun({
        input: reservation.input,
        idempotencyKey: key,
        context: { ...context, requestId: reservation.requestId },
        agentSnapshot: parseAgentSnapshot(reservation.agentSnapshot),
        ...(reservation.upstreamSessionId === null
          ? {}
          : { upstreamSessionId: reservation.upstreamSessionId }),
      });
    } catch (error) {
      if (rejected(error)) store.discardRunRequest(context, key);
      throw error;
    }
    const run = store.recordRun(context, reservation, key, created);
    onStored(reservation.sessionId, run.id);
    return { run, created: created.created, replayed: false };
  }

  async function settle({ context, reservation, key }: PendingRun): Promise<RunRecord> {
    const { run } = await submit(context, reservation, key);
    retries.delete(reservation.sessionId);
    return run;
  }

  // 原键可能已随页面刷新丢失。先确认上一次提交，再决定能否接受这一次。
  async function settlePrevious(sessionId: string): Promise<void> {
    const pending = store.pendingRun(sessionId);
    if (!pending) return;
    let run;
    try {
      run = await settle(pending);
    } catch (error) {
      // 仍不确定时保留意向，由后面的预留检查返回可重试的冲突。
      if (error instanceof AgentError) return;
      throw error;
    }
    throw new BffError(
      409,
      'invalid_request',
      '上一次提交已经恢复，请先查看它的结果，再决定是否提交这一次',
      false,
      { reason: 'run_recovered', runId: run.id },
    );
  }

  function recover(sessionId: string): void {
    void enqueue(sessionId, async () => {
      const pending = store.pendingRun(sessionId);
      if (pending) await settle(pending);
    }).catch((error: unknown) => {
      const attempts = (retries.get(sessionId)?.attempts ?? 0) + 1;
      const backoff = Math.min(MAX_RECOVERY_BACKOFF_MS, intervalMs * 2 ** Math.min(attempts, 10));
      retries.set(sessionId, { attempts, nextAt: Date.now() + backoff });
      if (!(error instanceof AgentError)) {
        console.error('恢复待确认的运行失败', { sessionId, error });
      }
    });
  }

  function tick(): void {
    const sessions = store.pendingRunSessions();
    const pending = new Set(sessions);
    for (const sessionId of retries.keys()) {
      if (!pending.has(sessionId)) retries.delete(sessionId);
    }
    const now = Date.now();
    const due = sessions.filter(
      (sessionId) => !queues.has(sessionId) && (retries.get(sessionId)?.nextAt ?? 0) <= now,
    );
    for (const sessionId of due.slice(0, RECOVERY_CONCURRENCY)) recover(sessionId);
  }

  return {
    start(): void {
      if (!closing) timer ??= setInterval(tick, intervalMs).unref();
    },
    async close(): Promise<void> {
      closing = true;
      clearInterval(timer);
      await Promise.all(queues.values());
    },
    create(
      context: Stage12RequestContext,
      sessionId: string,
      submission: RunRequest,
      key: string,
    ): Promise<CreatedRun> {
      return enqueue(sessionId, async () => {
        if (!store.hasRunRequest(context, key)) await settlePrevious(sessionId);
        // 先查原请求，重放时复用已落库的计划，即使知识服务暂时不可用。
        let reservation = store.checkRunReservation(context, sessionId, key, submission);
        if (!reservation) {
          const input = 'input' in submission ? submission.input : await submission.resolveInput();
          reservation = store.reserveRun(context, sessionId, key, submission, input);
        }
        if (reservation.runId === null) return submit(context, reservation, key);
        const existing = store.findRun(context, reservation.runId);
        if (!existing) throw new Error('幂等记录对应的运行不存在');
        return { run: existing, created: false, replayed: true };
      });
    },
  };
}
