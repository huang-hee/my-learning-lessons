import { exponential, type Backoff } from './backoff.js';
import { sleep } from './internal/sleep.js';

export type { Backoff } from './backoff.js';

export interface RetryOptions {
  /** 失败后最多再试几次，默认 3 */
  retries?: number;
  /** 第几次重试之前等多久，默认指数退避 */
  backoff?: Backoff;
}

/** 重试用完仍然失败：attempts 是一共试了几次，cause 是最后一次的错误 */
export class RetryError extends Error {
  readonly attempts: number;

  constructor(attempts: number, cause: unknown) {
    super(`试了 ${attempts} 次仍然失败`, { cause });
    this.name = 'RetryError';
    this.attempts = attempts;
  }
}

export interface RetryStats {
  /** 调用 retry 的次数 */
  calls: number;
  /** 重试的次数（第一次尝试不算） */
  retries: number;
  /** 重试用完仍然失败的次数 */
  failures: number;
}

// 整个进程共用一份统计：同一个进程里不管从哪里导入，都应当是这一份
const stats: RetryStats = { calls: 0, retries: 0, failures: 0 };

export function getStats(): RetryStats {
  return { ...stats };
}

export async function retry<T>(
  task: (attempt: number) => Promise<T>,
  { retries = 3, backoff = exponential() }: RetryOptions = {},
): Promise<T> {
  stats.calls += 1;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      if (attempt > retries) {
        stats.failures += 1;
        throw new RetryError(attempt, error);
      }
    }
    stats.retries += 1;
    await sleep(backoff(attempt));
  }
}
