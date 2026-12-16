// 第 4 题：收窄在回调里还算不算数。

// region question
/** 把回调存起来，稍后再调用 */
declare function later(callback: () => void): void;

type Run = { status: 'running'; startedAt: number } | { status: 'queued' };

export function report(run: Run): void {
  if (run.status === 'running') {
    later(() => console.log(run.startedAt)); // ①
  }
}

export function reportThenReset(run: Run): void {
  if (run.status === 'running') {
    later(() => console.log(run.startedAt)); // ②
  }
  run = { status: 'queued' };
}
// endregion question
