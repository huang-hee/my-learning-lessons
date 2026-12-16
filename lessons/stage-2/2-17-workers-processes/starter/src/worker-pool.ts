// 线程池：同时最多 size 个工作线程，每个线程一次只算一个任务，其余任务排队。
// 线程崩溃了补一个新的；任务可以取消；关闭时结束所有线程，进程才能退出。

import { pathToFileURL } from 'node:url';
import type { TransferListItem } from 'node:worker_threads';

// region types
export interface WorkerPoolOptions {
  /** 工作文件：在里面用 serveTasks 处理任务 */
  filename: string | URL;
  /** 最多同时有几个线程 */
  size: number;
}

export interface RunOptions {
  /** 取消：排队中的不再开始，正在算的连同线程一起结束 */
  signal?: AbortSignal;
  /** 要转移给工作线程的对象（如大的 ArrayBuffer），转移后这一侧不能再用 */
  transfer?: readonly TransferListItem[];
}

export interface WorkerPool {
  /** 把 input 交给一个工作线程，返回它算出的结果 */
  run<T = unknown>(input: unknown, options?: RunOptions): Promise<T>;
  /** 拒绝排队中的任务，结束所有线程 */
  close(): Promise<void>;
}
// endregion types

// region starter
// 起始版本：不开线程，直接在主线程上调用工作文件导出的 handle。结果是对的，但计算期间主线程被占住
export function createWorkerPool({ filename }: WorkerPoolOptions): WorkerPool {
  const url = filename instanceof URL ? filename.href : pathToFileURL(filename).href;
  return {
    async run<T>(input: unknown) {
      const { handle } = (await import(url)) as { handle: (input: unknown) => unknown };
      return (await handle(input)) as T;
    },
    async close() {},
  };
}
// endregion starter
