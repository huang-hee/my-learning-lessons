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
      const job = await queue.claim();
      if (job === null) {
        // 没有任务：等一会儿再领；stop() 会提前叫醒它
        await sleep(pollIntervalMs, undefined, { signal: stopping.signal }).catch(() => {});
        continue;
      }
      await run(job);
    }
  }
  // endregion start

  // region run
  /** 起始版本：不续租；处理函数出错时，错误一路抛出，整个消费循环就此结束。第 2 步改 */
  async function run(job: ClaimedJob): Promise<void> {
    void heartbeatIntervalMs;
    void onError;
    await handlers[job.kind]!(job);
    await queue.complete(job);
  }
  // endregion run

  // region stop
  const running = loop().catch((error: unknown) => {
    console.error('消费循环出错，退出了：', error);
  });
  return {
    async stop() {
      stopping.abort();
      await running;
    },
  };
}
// endregion stop
