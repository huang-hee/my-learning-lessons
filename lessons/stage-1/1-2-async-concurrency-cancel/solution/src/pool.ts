// 有上限的并发池：同时最多跑 concurrency 个任务，每个任务有超时，整体可以取消。

// region types
/** 一个任务：收到一个 signal，取消或超时时它会被中止；任务要把它传给 fetch 等能中断的操作 */
export type Task<T> = (signal: AbortSignal) => Promise<T>;

/** 每个任务的结果：成功，或者带原因的失败 */
export type TaskResult<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'timeout' } // 单个任务超过 timeoutMs
  | { status: 'aborted' } // 整体被取消：进行中的被中断，没开始的不再开始
  | { status: 'error'; error: unknown }; // 任务自己抛出的错误

export interface PoolOptions {
  /** 同时最多进行几个任务 */
  concurrency: number;
  /** 单个任务从开始执行算起最多多久，排队的时间不算 */
  timeoutMs: number;
}

export interface RunOptions {
  /** 取消整批任务 */
  signal?: AbortSignal;
}

export interface Pool {
  /** 执行一批任务，结果与 tasks 同序；任务失败不会让 run 拒绝 */
  run<T>(tasks: readonly Task<T>[], options?: RunOptions): Promise<TaskResult<T>[]>;
}
// endregion types

// region create-pool
export function createPool({ concurrency, timeoutMs }: PoolOptions): Pool {
  return {
    async run<T>(tasks: readonly Task<T>[], { signal }: RunOptions = {}) {
      const results = new Array<TaskResult<T>>(tasks.length);
      let next = 0; // 下一个要领取的任务下标

      // 每个「工人」做完一个就去领下一个，直到领完：有空位就立刻补上
      async function worker() {
        while (next < tasks.length) {
          const index = next;
          next += 1;
          results[index] = await runOne(tasks[index]!, timeoutMs, signal);
        }
      }

      const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
      await Promise.all(workers);
      return results;
    },
  };
}
// endregion create-pool

// region run-one
async function runOne<T>(
  task: Task<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<TaskResult<T>> {
  if (signal?.aborted) return { status: 'aborted' }; // 已经取消了：不再开始
  const timeout = AbortSignal.timeout(timeoutMs); // 从这一刻开始计时，排队的时间不算
  // 整体取消或单个超时，任何一个发生都中止这个任务
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    return { status: 'fulfilled', value: await task(combined) };
  } catch (error) {
    // 先看是不是被中止的，剩下的才是任务自己的错误
    if (signal?.aborted) return { status: 'aborted' };
    if (timeout.aborted) return { status: 'timeout' };
    return { status: 'error', error };
  }
}
// endregion run-one
