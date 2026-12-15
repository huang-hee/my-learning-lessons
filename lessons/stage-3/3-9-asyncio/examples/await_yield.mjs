// JavaScript 的 await 总会让出一次：await 后面的代码放进微任务队列，排在已经排队的回调之后。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/await_yield.mjs
// 对照的 Python 版本：uv run python -m examples.await_yield

// region no-wait
async function noWait() {
  return '不需要等待，直接返回'; // 函数体里没有任何 await
}
// endregion no-wait

// region probe
async function didOtherJobRun(label, wait) {
  let ran = false;
  queueMicrotask(() => {
    ran = true; // 先排一个别的微任务
  });
  await wait();
  console.log(`${label}：期间别的任务执行了吗？${ran ? '执行了' : '没有'}`);
}

const done = noWait();
await done;
await didOtherJobRun('① await 不会挂起的 async 函数', noWait);
await didOtherJobRun('② await 已经完成的 Promise', () => done);
await didOtherJobRun('③ await 一个普通值', () => 42);
// endregion probe
