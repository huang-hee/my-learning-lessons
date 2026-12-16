// 线程池只有几个线程：同时发 1、4、5、8 个 pbkdf2，看耗时怎么成台阶；
// 再在 8 个哈希进行中读一个小文件、查一次 DNS、按 IP 和按域名各发一个本机网络请求，看谁被拖慢。
// 在课程目录 lessons/stage-2/2-1-node-runtime 下运行：node examples/threadpool-steps.ts
// 换线程池大小：UV_THREADPOOL_SIZE=8 node examples/threadpool-steps.ts

import { pbkdf2 } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';

const pbkdf2Async = promisify(pbkdf2);
const ms = (value: number) => value.toFixed(0).padStart(4);

// region steps
const ITERATIONS = 1_000_000;
const hash = () => pbkdf2Async('密码', '盐', ITERATIONS, 32, 'sha256');
await hash(); // 先热身一次，不把第一次的准备开销算进去

console.log(`线程池大小：${process.env['UV_THREADPOOL_SIZE'] ?? '4（默认）'}`);
console.log('① 同时发 N 个 pbkdf2，每个各用了多少毫秒才完成（按完成先后排列）');
for (const count of [1, 4, 5, 8]) {
  const start = performance.now();
  const done = await Promise.all(
    Array.from({ length: count }, () => hash().then(() => performance.now() - start)),
  );
  console.log(
    `   ${count} 个：${done
      .sort((a, b) => a - b)
      .map(ms)
      .join(' ')}`,
  );
}
// endregion steps

// region others
const server = createServer((_req, res) => res.end('ok'));
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const port = typeof address === 'object' && address ? address.port : 0;
/** 发一个新连接上的请求；host 写域名时，建立连接前要先用 dns.lookup 查地址 */
const request = (host: string) =>
  new Promise<void>((resolve) =>
    get({ host, port, agent: false }, (res) => res.resume().on('end', resolve)),
  );

/** 从现在开始计时，等 promise 完成，返回用了多少毫秒 */
async function timed(promise: Promise<unknown>): Promise<number> {
  const start = performance.now();
  await promise;
  return performance.now() - start;
}

console.log('② 8 个 pbkdf2 进行中，再做四件小事，各用了多少毫秒');
const cpuBefore = process.cpuUsage();
const wallStart = performance.now();
const hashes = Promise.all(Array.from({ length: 8 }, hash));
const [file, dns, byIp, byName] = await Promise.all([
  timed(readFile(import.meta.filename)),
  timed(lookup('localhost')),
  timed(request('127.0.0.1')),
  timed(request('localhost')),
]);
await hashes;
const cpu = process.cpuUsage(cpuBefore);
const busyCores = (cpu.user + cpu.system) / 1000 / (performance.now() - wallStart);
console.log(`   读一个小文件：      ${ms(file)}`);
console.log(`   dns.lookup：        ${ms(dns)}`);
console.log(`   本机请求（按 IP）： ${ms(byIp)}`);
console.log(`   本机请求（按域名）：${ms(byName)}`);
console.log(
  `   这段时间平均有 ${busyCores.toFixed(1)} 个核在忙，本机可用的核有 ${availableParallelism()} 个`,
);
server.close();
// endregion others
