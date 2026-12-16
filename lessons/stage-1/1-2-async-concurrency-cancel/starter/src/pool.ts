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

// region starter
/**
 * 起始版本：一个接一个地执行，没有超时，不理会 signal，任务出错时整个 run 跟着拒绝。
 * 按课文「动手写」把它改成有上限的并发。
 */
export function createPool(options: PoolOptions): Pool {
  void options;
  return {
    async run<T>(tasks: readonly Task<T>[]) {
      const results: TaskResult<T>[] = [];
      for (const task of tasks) {
        const value = await task(new AbortController().signal);
        results.push({ status: 'fulfilled', value });
      }
      return results;
    },
  };
}
// endregion starter
