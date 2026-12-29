// 现成的文件：从收件表取一件、处理、记下结果；以及在后台不停地取
import type { DatabaseSync } from 'node:sqlite';
import { parseEvent, type PolicyEvent } from './event.ts';
import { claim, complete, fail } from './inbox.ts';

// #region process-next
export type WorkerOptions = {
  db: DatabaseSync;
  now: () => number;
  /** 找出这一版制度影响了哪些答复。要查别的系统，可能很慢，也可能失败 */
  findAffected: (event: PolicyEvent) => Promise<string[]>;
  /** 处理的时限，要比租约短 */
  timeoutMs?: number;
};

export type Outcome = 'idle' | 'done' | 'stale' | 'lost' | 'retry' | 'dead';

export async function processNext(options: WorkerOptions): Promise<Outcome> {
  const { db, now, findAffected, timeoutMs = 45_000 } = options;
  const job = claim(db, now());
  if (!job) return 'idle';
  try {
    const event = parseEvent(Buffer.from(job.body));
    if (!event) throw new Error('正文不符合约定');
    const affected = await withTimeout(findAffected(event), timeoutMs);
    const { policyId, version } = event;
    return complete(db, job, { policyId, version, affected }, now());
  } catch (error) {
    return fail(db, job, error instanceof Error ? error.message : String(error), now());
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(`超过 ${ms} 毫秒没有完成`)), ms);
  try {
    return await Promise.race([work, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}
// #endregion process-next

// #region start-worker
export function startWorker(options: WorkerOptions, pollMs = 1000) {
  let running: Promise<void> | undefined;
  let stopped = false;

  async function drain() {
    try {
      while (!stopped && (await processNext(options)) !== 'idle');
    } catch (error) {
      console.error('收件表暂时不能用', error);
    }
  }
  /** 有新事件时叫醒它；正在处理时不重复启动 */
  function wake(): Promise<void> {
    running ??= drain().finally(() => (running = undefined));
    return running;
  }
  // 等着重试的、上次没处理完的，靠定时查看
  const timer = setInterval(() => void wake(), pollMs);
  void wake();
  return {
    wake,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
// #endregion start-worker
