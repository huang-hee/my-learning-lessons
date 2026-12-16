// 同样抓 12 个地址：一个接一个、全部同时、最多同时 3 个，各要多久、被拒绝几个。
// 本地服务处理每个请求要 100 毫秒，同时最多接待 3 个，再多就返回 429（请求过多）。
// 在课程目录 lessons/stage-1/1-2-async-concurrency-cancel 下运行：node examples/all-at-once.ts
import { startServer } from '../dev/server.ts';
import { createPool } from '../solution/src/pool.ts';

const server = await startServer({ capacity: 3 });
const urls = Array.from({ length: 12 }, (_, index) => server.url(`/delay/100?n=${index}`));

// region three-ways
async function oneByOne() {
  const statuses: number[] = [];
  for (const url of urls) statuses.push((await fetch(url)).status);
  return statuses;
}

async function allAtOnce() {
  const responses = await Promise.all(urls.map((url) => fetch(url)));
  return responses.map((response) => response.status);
}

async function atMostThree() {
  const pool = createPool({ concurrency: 3, timeoutMs: 5000 });
  const results = await pool.run(
    urls.map((url) => async (signal) => (await fetch(url, { signal })).status),
  );
  return results.map((result) => (result.status === 'fulfilled' ? result.value : 0));
}
// endregion three-ways

for (const [label, run] of [
  ['一个接一个', oneByOne],
  ['全部同时', allAtOnce],
  ['最多同时 3 个', atMostThree],
] as const) {
  const start = performance.now();
  const statuses = await run();
  const seconds = ((performance.now() - start) / 1000).toFixed(2);
  const rejected = statuses.filter((status) => status === 429).length;
  console.log(
    `${label}：用时 ${seconds} 秒，成功 ${statuses.length - rejected} 个，被拒绝 ${rejected} 个`,
  );
}
await server.close();
