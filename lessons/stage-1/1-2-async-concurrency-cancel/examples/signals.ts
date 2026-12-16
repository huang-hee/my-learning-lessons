// AbortSignal 的几个细节：reason 是什么、AbortSignal.any 怎么组合、监听器为什么会越积越多。
// 在课程目录 lessons/stage-1/1-2-async-concurrency-cancel 下运行：node examples/signals.ts
import { getEventListeners } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const describe = (reason: unknown) =>
  reason instanceof Error ? `${reason.name}：${reason.message}` : String(reason);

// region reason
console.log('① reason：取消的原因');
const plain = new AbortController();
plain.abort();
console.log(`   abort() 不传参数：${describe(plain.signal.reason)}`);

const custom = new AbortController();
custom.abort(new Error('用户点了停止'));
console.log(`   abort(new Error(...))：${describe(custom.signal.reason)}`);

const timeout = AbortSignal.timeout(50);
await sleep(60);
console.log(`   AbortSignal.timeout(50) 到点后：${describe(timeout.reason)}`);
// endregion reason

// region any
console.log('② AbortSignal.any：任何一个取消，组合出来的就取消');
const user = new AbortController();
const perTask = AbortSignal.timeout(10_000);
const combined = AbortSignal.any([user.signal, perTask]);
user.abort(new Error('用户点了停止'));
console.log(`   组合信号 aborted = ${combined.aborted}，reason = ${describe(combined.reason)}`);
console.log(`   另一个输入（超时信号）没受影响：aborted = ${perTask.aborted}`);
// endregion any

// region listeners
console.log('③ 一个长期存在的 signal（比如整页共用的「全部停止」），跑 1000 个任务之后：');
const page = new AbortController();
for (let task = 0; task < 1000; task += 1) {
  const own = new AbortController();
  page.signal.addEventListener('abort', () => own.abort(page.signal.reason)); // 每个任务挂一个，没人摘
}
console.log(
  `   用 addEventListener 转发：signal 上挂着 ${getEventListeners(page.signal, 'abort').length} 个监听器`,
);

const tidy = new AbortController();
for (let task = 0; task < 1000; task += 1) {
  AbortSignal.any([tidy.signal, AbortSignal.timeout(10_000)]);
}
console.log(
  `   用 AbortSignal.any 组合：signal 上挂着 ${getEventListeners(tidy.signal, 'abort').length} 个监听器`,
);
// endregion listeners
