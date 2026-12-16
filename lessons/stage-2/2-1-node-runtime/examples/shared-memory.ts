// 和 PHP 对照：PHP 每个请求在干净的环境里执行，结束就清空；Node 一个进程处理所有请求，模块里的变量大家共用。
// 在课程目录 lessons/stage-2/2-1-node-runtime 下运行：node examples/shared-memory.ts

import { createServer, type Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

// region counter
// 模块顶层的变量：进程启动时创建一次，之后每个请求读写的都是同一个
let visits = 0;
const counter = createServer((_req, res) => {
  visits += 1;
  res.end(`第 ${visits} 次访问`);
});
// endregion counter

const counterUrl = await listen(counter);
console.log('① 连续请求 3 次，模块顶层的计数器');
for (let i = 0; i < 3; i += 1) console.log(`   ${await (await fetch(counterUrl)).text()}`);
counter.close();

// region leak
// 把「当前用户」放在模块变量里：同步代码里没问题，中间一 await，别的请求就插进来改掉了它
let currentUser = '';
const greeter = createServer((req, res) => {
  void (async () => {
    currentUser = new URL(req.url ?? '/', 'http://x').searchParams.get('user') ?? '';
    await sleep(20); // 假装查了一次数据库
    res.end(`你好，${currentUser}`);
  })();
});
// endregion leak

const greeterUrl = await listen(greeter);
console.log('② 小明和小红同时请求，各自应该看到自己的名字');
const [ming, hong] = await Promise.all([
  fetch(`${greeterUrl}/?user=小明`).then((res) => res.text()),
  fetch(`${greeterUrl}/?user=小红`).then((res) => res.text()),
]);
console.log(`   小明收到：${ming}`);
console.log(`   小红收到：${hong}`);
greeter.close();

// region cache
// 一个没有上限的缓存：每个请求都往里放，进程不重启就永远不会清掉
const cache = new Map<string, string>();
const before = process.memoryUsage().heapUsed;
for (let i = 0; i < 100_000; i += 1) cache.set(`会话-${i}`, '一条消息'.repeat(20));
const grown = (process.memoryUsage().heapUsed - before) / 1024 / 1024;
// endregion cache
console.log(
  `③ 模拟 10 万个请求各往缓存里放一条，堆内存多了 ${grown.toFixed(0)} MB，而且不会自己回落`,
);
