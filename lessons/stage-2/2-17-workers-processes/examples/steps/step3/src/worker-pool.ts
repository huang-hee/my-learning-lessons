// 线程池：同时最多 size 个工作线程，每个线程一次只算一个任务，其余任务排队。
// 线程崩溃了补一个新的；任务可以取消；关闭时结束所有线程，进程才能退出。

// region imports
import { Worker, type TransferListItem } from 'node:worker_threads';
import type { WorkerReply } from './worker-runtime.ts';
// endregion imports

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

// region job
interface Job {
  input: unknown;
  transfer: readonly TransferListItem[];
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Slot {
  worker: Worker;
  /** 正在算的任务；空闲时为 undefined */
  job?: Job;
}

/** AbortSignal 的 reason 不一定是 Error，统一成 Error 再交给调用方 */
function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}
// endregion job

export function createWorkerPool({ filename, size }: WorkerPoolOptions): WorkerPool {
  // region state
  const queue: Job[] = []; // 排队中的任务，先来的在前
  const slots = new Set<Slot>(); // 活着的线程
  let closed = false;
  // endregion state

  // region settle
  /** 任务结束：不再关心取消，交出结果 */
  function settle(job: Job, error: Error | undefined, value?: unknown) {
    if (job.onAbort) job.signal?.removeEventListener('abort', job.onAbort);
    if (error) job.reject(error);
    else job.resolve(value);
  }
  // endregion settle

  // region spawn
  /** 开一个新线程。它崩溃时只影响手上那个任务，之后由 dispatch 按需补上新线程 */
  function spawn(): Slot {
    const slot: Slot = { worker: new Worker(filename) };
    let crash: Error | undefined;
    slot.worker.on('message', (reply: WorkerReply) => {
      const job = slot.job;
      slot.job = undefined;
      if (job) {
        if (reply.ok) settle(job, undefined, reply.value);
        else settle(job, Object.assign(new Error(reply.error.message), { name: reply.error.name }));
      }
      dispatch();
    });
    slot.worker.on('error', (error: Error) => (crash = error)); // 线程里有没接住的异常，之后会收到 exit
    slot.worker.on('exit', (code) => {
      if (!slots.delete(slot)) return; // 是我们自己结束的（取消、关闭），已经处理过
      const job = slot.job;
      if (job) settle(job, crash ?? new Error(`工作线程意外退出，退出码 ${code}`));
      dispatch(); // 线程少了一个，还有排队的任务时会补上新线程
    });
    slots.add(slot);
    return slot;
  }
  // endregion spawn

  // region dispatch
  /** 有排队的任务，就交给空闲的线程；没有空闲线程但还没到上限，就开一个新的 */
  function dispatch() {
    while (queue.length > 0) {
      let slot = [...slots].find((candidate) => candidate.job === undefined);
      if (!slot) {
        if (slots.size >= size) return;
        slot = spawn();
      }
      const job = queue.shift()!;
      slot.job = job;
      // 第二个参数是转移列表：里面的 ArrayBuffer 直接交给工作线程，不复制
      slot.worker.postMessage(job.input, job.transfer);
    }
  }
  // endregion dispatch

  // region retire
  /** 结束一个线程：从池子里拿掉，正在算的任务以 error 结束 */
  function retire(slot: Slot, error: Error): Promise<number> {
    slots.delete(slot);
    if (slot.job) settle(slot.job, error);
    slot.job = undefined;
    return slot.worker.terminate();
  }
  // endregion retire

  return {
    // region run
    run<T>(input: unknown, { signal, transfer = [] }: RunOptions = {}) {
      return new Promise<T>((resolve, reject) => {
        if (closed) return reject(new Error('线程池已经关闭'));
        if (signal?.aborted) return reject(toError(signal.reason));
        const job: Job = {
          input,
          transfer,
          resolve: resolve as (value: unknown) => void,
          reject,
          signal,
        };
        if (signal) {
          job.onAbort = () => {
            const index = queue.indexOf(job);
            if (index !== -1) {
              queue.splice(index, 1); // 还在排队：拿掉就好
              settle(job, toError(signal.reason));
              return;
            }
            // 正在算：JavaScript 的计算没法从外面打断，只能结束整个线程
            const slot = [...slots].find((candidate) => candidate.job === job);
            if (slot) void retire(slot, toError(signal.reason)).then(dispatch);
          };
          signal.addEventListener('abort', job.onAbort, { once: true });
        }
        queue.push(job);
        dispatch();
      });
    },
    // endregion run
    // region close
    async close() {
      closed = true;
      const error = new Error('线程池已经关闭');
      for (const job of queue.splice(0)) settle(job, error);
      await Promise.all([...slots].map((slot) => retire(slot, error)));
    },
    // endregion close
  };
}
