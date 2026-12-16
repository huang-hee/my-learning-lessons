// setTimeout(0) 和 setImmediate 谁先执行：在主模块里不确定，在 I/O 回调里确定；以及 ESM 顶层的一个特例。
// 在课程目录 lessons/stage-2/2-2-node-event-loop 下运行：node examples/order.ts

import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs';

// region main-module
// 每次启动一个新进程，在主模块里同时排下 setTimeout(0) 和 setImmediate，记下谁先执行。
// busyMs：排完以后主模块又同步忙了多少毫秒，再进入事件循环
function firstOf(busyMs: number): string {
  const script =
    `setTimeout(() => process.stdout.write('setTimeout'), 0);` +
    `setImmediate(() => process.stdout.write(' setImmediate'));` +
    `const end = performance.now() + ${busyMs}; while (performance.now() < end) {}`;
  const output = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  return output.startsWith('setTimeout') ? 'setTimeout' : 'setImmediate';
}
for (const busyMs of [0, 2]) {
  const firsts = Array.from({ length: 20 }, () => firstOf(busyMs));
  const timeoutFirst = firsts.filter((first) => first === 'setTimeout').length;
  console.log(
    `① 主模块里排完、又忙了 ${busyMs} 毫秒：20 个进程里 setTimeout 先 ${timeoutFirst} 次，setImmediate 先 ${20 - timeoutFirst} 次`,
  );
}
// endregion main-module

// region in-io
// 在读文件的回调里排：回调在 poll 阶段执行，接下来一定是 check 阶段
const inIo: string[] = [];
for (let round = 0; round < 20; round += 1) {
  await new Promise<void>((resolve) => {
    readFile(import.meta.filename, () => {
      let first = '';
      setTimeout(() => {
        first ||= 'setTimeout';
        resolve();
      }, 0);
      setImmediate(() => {
        first ||= 'setImmediate';
        inIo.push(first);
      });
    });
  });
}
console.log('② 读文件的回调里排 20 次：');
console.log(`   setImmediate 先：${inIo.filter((first) => first === 'setImmediate').length} 次`);
// endregion in-io

// region esm-top
// 这个文件是 ES 模块：顶层代码本身就在清空微任务队列的过程中执行
const top: string[] = [];
process.nextTick(() => top.push('nextTick'));
queueMicrotask(() => top.push('queueMicrotask'));
await new Promise((resolve) => setTimeout(resolve, 10));
console.log(`③ ES 模块顶层：${top.join(' → ')}`);

const inCallback: string[] = [];
await new Promise<void>((resolve) => {
  setTimeout(() => {
    process.nextTick(() => inCallback.push('nextTick'));
    queueMicrotask(() => inCallback.push('queueMicrotask'));
    setTimeout(resolve, 10);
  }, 0);
});
console.log(`   定时器回调里：${inCallback.join(' → ')}`);
// endregion esm-top
