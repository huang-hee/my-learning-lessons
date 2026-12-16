// 4 段要预测输出顺序的代码。不要改这个文件：判题运行的是课程里的原版，改了也不影响判题。
// 每段代码都通过 log 打印，判题把打印的内容按先后记下来，和 predictions.ts 里的预测对比。

export type Log = (text: string) => void;

// region snippet1
/** 第 1 段：同步代码、Promise、queueMicrotask、setTimeout */
export function snippet1(log: Log): void {
  log('A');
  setTimeout(() => log('B'), 0);
  void Promise.resolve().then(() => log('C'));
  queueMicrotask(() => log('D'));
  log('E');
}
// endregion snippet1

// region snippet2
/** 第 2 段：async 函数在 await 处被切开 */
export function snippet2(log: Log): void {
  async function task() {
    log('B');
    await Promise.resolve();
    log('D');
  }

  log('A');
  setTimeout(() => log('F'), 0);
  void task().then(() => log('E'));
  void Promise.resolve().then(() => log('C'));
}
// endregion snippet2

// region snippet3
/** 第 3 段：微任务里再排微任务，定时器回调里再排微任务 */
export function snippet3(log: Log): void {
  setTimeout(() => {
    log('T1');
    void Promise.resolve().then(() => log('M3'));
  }, 0);
  setTimeout(() => log('T2'), 0);
  void Promise.resolve().then(() => {
    log('M1');
    queueMicrotask(() => log('M2'));
  });
  log('S');
}
// endregion snippet3

// region snippet4
/** 第 4 段：用微任务「让出」和用定时器让出，排在前面的定时器什么时候执行 */
export function snippet4(log: Log): void {
  setTimeout(() => log('定时器'), 0);

  void (async () => {
    for (let round = 1; round <= 2; round += 1) {
      await Promise.resolve();
      log(`微任务让出 ${round}`);
    }
    for (let round = 1; round <= 2; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      log(`定时器让出 ${round}`);
    }
  })();
}
// endregion snippet4
