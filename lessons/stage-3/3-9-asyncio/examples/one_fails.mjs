// 三个任务里有一个失败：Promise.all 立即 reject，其余任务不会停，继续跑完。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/one_fails.mjs
// 对照的 Python 版本：uv run python -m examples.one_fails

const started = performance.now();
const log = (text) =>
  console.log(`[${((performance.now() - started) / 1000).toFixed(2)}s] ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// region all
async function job(name, ms, fail = false) {
  await sleep(ms);
  if (fail) throw new Error(`${name} 出错`);
  log(`${name}：完成`);
  return name;
}

try {
  await Promise.all([job('A', 100), job('B', 50, true), job('C', 200)]);
} catch (error) {
  log(`Promise.all 拒绝：${error.message}`);
}
// endregion all
