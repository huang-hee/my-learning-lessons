// 调用 async 函数时发生了什么：JavaScript 立即开始执行函数体，直到第一个 await 才返回 Promise。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/call_async.mjs
// 对照的 Python 版本：uv run python -m examples.call_async

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// region greet
async function greet(name) {
  console.log(`   greet('${name}') 开始执行`);
  await sleep(100);
  console.log(`   greet('${name}') 执行完毕`);
  return `你好，${name}`;
}
// endregion greet

// region call
console.log("1. 调用 greet('A')");
const promise = greet('A');
console.log(`   拿到的是 ${promise.constructor.name}，函数体已经执行到第一个 await`);

console.log('2. await 这个 Promise');
const result = await promise;
console.log(`   结果：${result}`);
// endregion call
