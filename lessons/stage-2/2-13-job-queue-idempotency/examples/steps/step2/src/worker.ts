import { setTimeout as sleep } from 'node:timers/promises';
import type { ClaimedJob, Queue } from './queue.ts';

// region types
export type Handler = (job: ClaimedJob) => Promise<unknown>;

export interface WorkerOptions {
  queue: Queue;
  /** 按任务的 kind 找处理函数 */
  handlers: Record<string, Handler>;
  /** 没有任务时，等多久再去领。默认 1000 毫秒 */
  pollIntervalMs?: number;
  /** 处理任务期间，每隔多久续一次租。要比队列的 visibilityMs 短得多，默认 10_000 毫秒 */
  heartbeatIntervalMs?: number;
  /** 领任务、完成、续租本身出错时调用（数据库断了之类），默认打印到标准错误 */
  onError?: (error: unknown, job: ClaimedJob | null) => void;
}

export interface Worker {
  /** 不再领新任务，等手上的任务做完（完成或报告失败）后返回 */
  stop(): Promise<void>;
}
// endregion types

// region start
export function startWorker(options: WorkerOptions): Worker {
  const { queue, handlers } = options;
  const pollIntervalMs = options.pollIntervalMs ?? 1000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10_000;
  const onError = options.onError ?? ((error) => console.error('消费者出错：', error));
  const stopping = new AbortController();

  async function loop(): Promise<void> {
    while (!stopping.signal.aborted) {
      let job: ClaimedJob | null = null;
      try {
        job = await queue.claim();
      } catch (error) {
        onError(error, null);
      }
      if (job === null) {
        // 没有任务（或者领的时候出错）：等一会儿再领；stop() 会提前叫醒它
        await sleep(pollIntervalMs, undefined, { signal: stopping.signal }).catch(() => {});
        continue;
      }
      await run(job);
    }
  }
  // endregion start

  // region run
  async function run(job: ClaimedJob): Promise<void> {
    // 处理期间定时续租：任务做得久，也不会被当成「消费者死了」交给别人
    const heartbeat = setInterval(() => {
      queue.extend(job).catch((error: unknown) => onError(error, job));
    }, heartbeatIntervalMs);
    let failure: { error: unknown } | null = null;
    try {
      const handler = handlers[job.kind];
      if (handler === undefined) throw new Error(`没有处理 ${job.kind} 的函数`);
      await handler(job);
    } catch (error) {
      // 处理函数抛出的可能不是 Error（throw '字符串'、throw undefined），一律接住
      failure = { error };
    } finally {
      clearInterval(heartbeat);
    }
    try {
      if (failure === null) await queue.complete(job);
      else await queue.fail(job, failure.error);
    } catch (error) {
      // 报告结果失败：租约到期后任务会被重新领走，所以处理函数要幂等
      onError(error, job);
    }
  }
  // endregion run

  // region stop
  const running = loop();
  return {
    async stop() {
      stopping.abort();
      await running;
    },
  };
}
// endregion stop
