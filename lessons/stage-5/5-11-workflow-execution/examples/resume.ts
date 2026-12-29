// 页面在运行中途打开：快照和事件怎样接上。
import { applyEvent } from '../solution/src/shared/apply.ts';
import type { Run, RunEvent } from '../solution/src/shared/contract.ts';
import { createExecutors } from '../solution/src/server/nodes.ts';
import { createRuns } from '../solution/src/server/runs.ts';
import { sample } from '../solution/src/server/sample.ts';

const runs = createRuns({ executors: createExecutors(5) });
runs.publish('travel-check', JSON.stringify(sample));
const { id } = runs.start('travel-check', 1, { city: '上海', amount: 820 });

/** 等到服务端做到第 seq 个事件，返回那一刻的运行 */
const reach = (seq: number) =>
  new Promise<Run>((resolve) => {
    const stop = runs.follow(id, () => {
      if (runs.get(id).last_seq < seq) return;
      stop();
      resolve(runs.get(id));
    });
  });
const numbers = (events: readonly RunEvent[]) => events.map((event) => event.seq).join('、');

// #region resume
const snapshot = await reach(5); // 页面取到快照
const { last_seq: now } = await reach(7); // 快照在路上的时候，又发生了两个事件
await runs.settled(id);

const missed = runs.eventsAfter(id, snapshot.last_seq);
console.log(`快照算到第 ${snapshot.last_seq} 个事件`);
console.log(`从 last_seq 接：收到 ${numbers(missed)}`);
console.log(`不带编号，只收从现在起的：收到 ${numbers(runs.eventsAfter(id, now))}`);

const page = missed.reduce(applyEvent, snapshot);
console.log(`页面算出 ${page.status}，和服务端相同：${equal(page, runs.get(id))}`);
// #endregion resume

function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
