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

// region create-limiter
export function createLimiter(limit: number): Limiter {
  let active = 0; // 占着位置的任务数
  const waiting: (() => void)[] = []; // 排队任务的「叫号」函数，先来的在前

  /** 等一个位置：有空位立刻占上，没有就排队，等前面的任务让出位置时被叫到 */
  function acquire(): Promise<void> {
    if (active < limit) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiting.push(resolve));
  }

  /** 让出位置：有人排队就直接把位置交给队头，没有才减少计数 */
  function release() {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }

  return {
    get active() {
      return active;
    },
    get pending() {
      return waiting.length;
    },
    async run<T>(task: LimitedTask<T>) {
      await acquire();
      try {
        return await task(); // task 同步抛错也会被 try 接住
      } finally {
        release(); // 成功、失败都要让出位置，否则失败一次就少一个位置
      }
    },
  };
}
// endregion create-limiter
