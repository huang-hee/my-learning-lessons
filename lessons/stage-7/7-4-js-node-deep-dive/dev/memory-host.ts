// 子进程：读十篇 2 MB 的原文，各取开头几个字，回收之后数还有几篇放不掉。
// 单独一个进程，内存里没有测试框架和别的用例留下的东西，结果才稳定
import { setTimeout as delay } from 'node:timers/promises';
import { fetchText, startService } from './harness.ts';

const DOCUMENTS = 10;
const originals: WeakRef<ArrayBufferLike>[] = [];
const service = await startService(process.argv[2]!, {
  readDocument: async () => {
    await delay(1);
    const whole = Buffer.alloc(2 * 1024 * 1024, '.');
    originals.push(new WeakRef(whole.buffer));
    return whole;
  },
});
let problem: string | undefined;
try {
  for (let index = 0; index < DOCUMENTS; index += 1) {
    await fetchText(`${service.base}/snippet?doc=${index}&start=0&end=20`);
  }
} catch (error) {
  problem = (error as Error).message;
}

let kept = DOCUMENTS;
for (let round = 0; round < 20 && kept > 0 && problem === undefined; round += 1) {
  // 数过的对象在这一轮任务里不会被回收，要先让出一轮再收
  await delay(10);
  globalThis.gc?.();
  await delay(10);
  kept = originals.filter((original) => original.deref() !== undefined).length;
}
await service.close();
process.send?.({ read: originals.length, kept, problem }, () => process.exit());
