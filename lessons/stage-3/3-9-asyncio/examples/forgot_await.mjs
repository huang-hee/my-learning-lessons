// 忘了 await：JavaScript 里函数照样执行，只是没人等它结束。
// 在课程目录 lessons/stage-3/3-9-asyncio 下运行：node examples/forgot_await.mjs
// 对照的 Python 版本：uv run python -m examples.forgot_await

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const saved = [];

// region forgot
async function save(note) {
  await sleep(10); // 假装在写数据库
  saved.push(note);
}

save('第一条'); // 忘了 await：函数照样执行，只是没人等它
await save('第二条');
await sleep(100);
console.log(`保存下来的：${JSON.stringify(saved)}`);
// endregion forgot
