// Node 的事件循环一直都在：脚本顶层代码跑完后，只要还有定时器等着，进程就不退出。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/event_loop.mjs
// 对照的 Python 版本：uv run python -m examples.event_loop

const started = performance.now();
const log = (text) =>
  console.log(`[${((performance.now() - started) / 1000).toFixed(2)}s] ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// region run
async function background() {
  await sleep(200);
  log('后台任务：完成');
}

async function main() {
  log('main：开始，启动后台任务，不等它');
  background();
  await sleep(50);
  log('main：返回');
}

await main();
log('顶层代码执行完毕，但定时器还在，进程不退出');
// endregion run
