// 判题用的工作文件：按 kind 做不同的事。用课程里原版的 worker-runtime.ts，学习者改了自己那份也不影响判题。
import { isMainThread, threadId } from 'node:worker_threads';
import { serveTasks } from '../../solution/src/worker-runtime.ts';

export type TaskInput =
  | { kind: 'echo'; value: unknown; waitMs?: number }
  /** 占住这个线程 ms 毫秒（不耗 CPU）；counter[0] 是正在执行的数量，counter[1] 是出现过的最大值，counter[2 + id] 记 id 号任务开始过 */
  | { kind: 'wait'; ms: number; id: number; counter: SharedArrayBuffer }
  | { kind: 'throw'; message: string }
  | { kind: 'crash' }
  | { kind: 'sum'; buffer: ArrayBuffer }
  | { kind: 'thread' };

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function handle(input: TaskInput): unknown {
  switch (input.kind) {
    case 'echo':
      if (input.waitMs) sleep(input.waitMs);
      return input.value;
    case 'wait': {
      const counter = new Int32Array(input.counter);
      Atomics.store(counter, 2 + input.id, 1);
      const now = Atomics.add(counter, 0, 1) + 1;
      let max = Atomics.load(counter, 1);
      while (now > max && Atomics.compareExchange(counter, 1, max, now) !== max)
        max = Atomics.load(counter, 1);
      sleep(input.ms);
      Atomics.sub(counter, 0, 1);
      return input.id;
    }
    case 'throw':
      throw new TypeError(input.message);
    case 'crash':
      // 在主线程上直接调用时不能真的退出，否则会结束整个判题进程
      if (isMainThread) throw new Error('在主线程上执行，没有工作线程可以崩溃');
      process.exit(7);
      break;
    case 'sum': {
      const bytes = new Uint8Array(input.buffer);
      let sum = 0;
      for (const byte of bytes) sum += byte;
      return { length: bytes.length, sum };
    }
    case 'thread':
      return threadId;
  }
}

serveTasks(handle);
