// 判题夹具开出的进程都带着这段代码：判题进程（owner）不在了就自己退出，最多活 60 秒。
// 被测代码没能结束它们、判题被 Ctrl+C 中断时，它们也不会一直留在机器上。

/** 给用 node -e 启动的进程用的代码片段 */
export function guardCode(owner: number): string {
  return `(${guard.toString()})(${String(owner)});`;
}

/** 当前进程自己用 */
export function guard(owner: number): void {
  setTimeout(() => process.exit(0), 60_000).unref();
  if (!Number.isInteger(owner)) return; // 没给进程号（单独运行时），只按时间兜底
  const check = () => {
    try {
      process.kill(owner, 0);
    } catch {
      process.exit(0);
    }
  };
  setInterval(check, 200).unref();
}
