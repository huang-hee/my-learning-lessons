// 判题用：一个任务在算、一个在排队时关闭线程池，记下两个任务的结果，再看关闭后交的任务怎样；之后进程应该自己退出。
import { join } from 'node:path';
import type * as PoolModule from '../../solution/src/worker-pool.ts';

const target = process.env['LESSON_TARGET'];
if (target === undefined) throw new Error('缺少 LESSON_TARGET');
const { createWorkerPool } = (await import(
  join(target, 'src', 'worker-pool.ts')
)) as typeof PoolModule;

const pool = createWorkerPool({ filename: join(import.meta.dirname, 'task-worker.ts'), size: 1 });

/** 任务最后怎样了；最多等 1 秒，等不到算「一直没有结束」。定时器到点就清掉，不拖住进程退出 */
async function outcome(promise: Promise<unknown>): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const result = await Promise.race([
    promise.then(
      () => '正常完成了',
      (error: unknown) =>
        error instanceof Error ? '拒绝了' : `以非 Error 的值拒绝：${String(error)}`,
    ),
    new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('一直没有结束'), 1000);
    }),
  ]);
  clearTimeout(timer);
  return result;
}

const running = pool.run({ kind: 'echo', value: 1, waitMs: 3000 });
const queued = pool.run({ kind: 'echo', value: 2 });
await new Promise((resolve) => setTimeout(resolve, 300));
const closing = pool.close();
const [runningOutcome, queuedOutcome] = await Promise.all([outcome(running), outcome(queued)]);
await outcome(closing);
// run 同步抛出的错误也算拒绝
const afterOutcome = await outcome(
  Promise.resolve().then(() => pool.run({ kind: 'echo', value: 3 })),
);
console.log(
  JSON.stringify({ running: runningOutcome, queued: queuedOutcome, after: afterOutcome }),
);
