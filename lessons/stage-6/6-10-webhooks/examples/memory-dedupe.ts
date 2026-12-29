// 只在内存里去重：并发时好用，处理卡住或进程重启就出问题
import { setImmediate } from 'node:timers/promises';

type Apply = (id: string) => Promise<void>;

// #region memory-dedupe
function processOnce(apply: Apply) {
  const done = new Set<string>();
  const pending = new Map<string, Promise<void>>();

  return async (id: string) => {
    if (done.has(id)) return 'duplicate';
    const shared = pending.get(id);
    if (shared) {
      await shared; // 同一个事件正在处理，等它的结果
      return 'duplicate';
    }
    const task = apply(id).then(() => void done.add(id));
    pending.set(id, task);
    try {
      await task;
      return 'applied';
    } finally {
      pending.delete(id);
    }
  };
}
// #endregion memory-dedupe

const settled = (work: Promise<string>) =>
  Promise.race<string>([work, setImmediate('一直没有结果')]);

const tasks: string[] = [];
const create: Apply = async (id) => {
  await setImmediate();
  tasks.push(id);
};

const receive = processOnce(create);
const both = await Promise.all([receive('evt-1'), receive('evt-1')]);
console.log(`两份同时到 → ${both.join('、')}，任务 ${tasks.length} 条`);

let calls = 0;
const stuck = processOnce(() => {
  calls += 1;
  return calls === 1 ? new Promise<void>(() => {}) : Promise.resolve();
});
console.log(`第一次处理卡住 → ${await settled(stuck('evt-2'))}`);
console.log(`恢复后再投递 → ${await settled(stuck('evt-2'))}，处理函数只调用过 ${calls} 次`);

const afterRestart = processOnce(create); // 进程重启，done 又是空的
console.log(`重启后再投递 → ${await afterRestart('evt-1')}，任务 ${tasks.length} 条`);
