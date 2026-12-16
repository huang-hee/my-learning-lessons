// 3 段要预测输出顺序的代码。不要改这个文件：判题运行的是课程里的原版，改了也不影响判题。
// 每段都从一次读文件的回调里开始：这样起点是事件循环里一个确定的阶段（poll），顺序才固定。
// 每段代码都通过 log 打印，判题把打印的内容按先后记下来，和 predict.ts 里的预测对比。

import { readFile } from 'node:fs';

export type Log = (text: string) => void;

// region snippet1
/** 第 1 段：读文件回调里的同步代码和四种异步回调 */
export function snippet1(log: Log, file: string): void {
  readFile(file, () => {
    log('A');
    setTimeout(() => log('T'), 0);
    setImmediate(() => log('I'));
    void Promise.resolve().then(() => log('P'));
    process.nextTick(() => log('N'));
    log('B');
  });
}
// endregion snippet1

// region snippet2
/** 第 2 段：两个 setImmediate 之间的 nextTick 和 Promise，再加一个 setTimeout */
export function snippet2(log: Log, file: string): void {
  readFile(file, () => {
    setTimeout(() => log('T'), 0);
    setImmediate(() => {
      log('I1');
      void Promise.resolve().then(() => log('P'));
      process.nextTick(() => log('N'));
    });
    setImmediate(() => log('I2'));
  });
}
// endregion snippet2

// region snippet3
/** 第 3 段：nextTick 里排 Promise，Promise 里排 nextTick */
export function snippet3(log: Log, file: string): void {
  readFile(file, () => {
    log('A');
    setImmediate(() => log('I'));
    void Promise.resolve().then(() => {
      log('P1');
      process.nextTick(() => log('N2'));
    });
    process.nextTick(() => {
      log('N1');
      void Promise.resolve().then(() => log('P2'));
    });
    log('B');
  });
}
// endregion snippet3
