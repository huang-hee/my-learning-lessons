// JavaScript 没有「从外面取消一个 Promise」：要把 AbortSignal 一路传下去，由被调用方自己检查。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/cancel.mjs
// 对照的 Python 版本：uv run python -m examples.cancel

import { setTimeout as sleep } from 'node:timers/promises';

let started = performance.now();
const log = (text) =>
  console.log(`[${((performance.now() - started) / 1000).toFixed(2)}s] ${text}`);

// region signal
async function download(signal) {
  log('download：打开连接');
  try {
    for (let chunk = 1; chunk <= 5; chunk += 1) {
      await sleep(100, undefined, { signal }); // 收到中止信号时这里会以 AbortError 拒绝
      log(`download：收到第 ${chunk} 块`);
    }
    return '完整内容';
  } finally {
    log('download：关闭连接');
  }
}

async function downloadIgnoringSignal() {
  for (let chunk = 1; chunk <= 5; chunk += 1) {
    await sleep(100); // 没有接收 signal，中止不了
  }
  log('downloadIgnoringSignal：照样跑完了');
  return '完整内容';
}
// endregion signal

// region abort
console.log('① 把 signal 传下去');
started = performance.now();
const controller = new AbortController();
setTimeout(() => controller.abort(), 250);
try {
  await download(controller.signal);
} catch (error) {
  log(`调用方：捕获 ${error.name}`);
}

console.log('② 没有传 signal');
started = performance.now();
const ignored = new AbortController();
setTimeout(() => ignored.abort(), 250);
await downloadIgnoringSignal();
log(`调用方：signal.aborted = ${ignored.signal.aborted}，但函数没有停下`);
// endregion abort
