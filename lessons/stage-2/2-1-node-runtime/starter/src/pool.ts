// 有上限的执行器：同时最多执行 limit 个任务，其余按提交的先后排队。
// 任务随请求陆续到达，整个进程共用一个执行器，所以它不知道一共会有多少任务。

// region types
/** 一个任务：调用时才开始执行 */
export type LimitedTask<T> = () => Promise<T>;

export interface RunOptions {
  /** 取消：只对还在排队的任务有效，已经开始的照常执行完 */
  signal?: AbortSignal;
}

export interface Limiter {
  /** 有空位就立刻执行 task，没有就排队；返回 task 的结果 */
  run<T>(task: LimitedTask<T>, options?: RunOptions): Promise<T>;
  /** 正在执行的任务数 */
  readonly active: number;
  /** 排队中的任务数 */
  readonly pending: number;
}
// endregion types

// region starter
// 起始版本：来一个执行一个，不限数量，也不排队
export function createLimiter(limit: number): Limiter {
  void limit;
  let active = 0;
  return {
    get active() {
      return active;
    },
    get pending() {
      return 0;
    },
    async run<T>(task: LimitedTask<T>) {
      active += 1;
      try {
        return await task();
      } finally {
        active -= 1;
      }
    },
  };
}
// endregion starter
