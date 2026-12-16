// process.nextTick 递归会饿死 I/O：nextTick 队列不清空，事件循环到不了 poll 阶段，读文件的回调一直等着。
// 在课程目录 lessons/stage-2/2-2-node-event-loop 下运行：node examples/starve.ts

import { readFile } from 'node:fs';

/** 用 schedule 递归地排 100 毫秒的小任务，同时读一个文件，看读文件的回调等了多久 */
function race(label: string, schedule: (callback: () => void) => void): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    let rounds = 0;
    let fileAt = -1;
    readFile(import.meta.filename, () => {
      fileAt = performance.now() - start;
    });
    // region again
    function again() {
      rounds += 1;
      if (performance.now() - start < 100) {
        schedule(again);
        return;
      }
      setTimeout(() => {
        console.log(
          `${label.padEnd(14)} 排了 ${String(rounds).padStart(7)} 次，读文件的回调在 ${fileAt.toFixed(1).padStart(5)} 毫秒时执行`,
        );
        resolve();
      }, 20);
    }
    schedule(again);
    // endregion again
  });
}

await race('nextTick', (callback) => process.nextTick(callback));
await race('setImmediate', (callback) => setImmediate(callback));
