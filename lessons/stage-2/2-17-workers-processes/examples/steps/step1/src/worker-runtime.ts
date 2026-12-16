// 工作线程这一侧的约定：每收到一条消息就是一个任务，算完回一条消息。
// 不用改这个文件：线程池（worker-pool.ts）和各个工作文件都按这里的格式收发。

import { isMainThread, parentPort } from 'node:worker_threads';

// region reply
/** 工作线程回给线程池的消息：成功带结果，失败带错误的名字和说明 */
export type WorkerReply =
  { ok: true; value: unknown } | { ok: false; error: { name: string; message: string } };
// endregion reply

// region serve
/**
 * 在工作线程里调用：每收到一条消息，就用 handle 算出结果再回一条消息。
 * handle 抛错时回一条失败消息，线程本身不退出，可以接着处理下一个任务。
 * 在主线程上调用时什么也不做：工作文件被直接导入时（比如起始代码在主线程上计算）不会出错。
 */
export function serveTasks<I, O>(handle: (input: I) => O | Promise<O>): void {
  if (isMainThread || parentPort === null) return;
  const port = parentPort;
  port.on('message', (input: I) => {
    void (async () => {
      let reply: WorkerReply;
      try {
        reply = { ok: true, value: await handle(input) };
      } catch (error) {
        const { name, message } = error instanceof Error ? error : new Error(String(error));
        reply = { ok: false, error: { name, message } };
      }
      port.postMessage(reply);
    })();
  });
}
// endregion serve
