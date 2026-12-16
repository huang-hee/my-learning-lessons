// 2.1 示例：用你的 server.ts 和 createLimiter 演示线程池被占满时发生什么。
// pnpm lesson demo 2.1 运行参考答案；加 --mine 运行 workspace 里自己的代码。
// 左边的时间从每一幕开始算。

import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type * as PoolModule from '../solution/src/pool.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { createLimiter } = (await import(join(target, 'src', 'pool.ts'))) as typeof PoolModule;

let sceneStart = performance.now();
const log = (text: string) =>
  console.log(`[${((performance.now() - sceneStart) / 1000).toFixed(2).padStart(5)}s] ${text}`);

/** 在子进程里启动 server.ts：线程池大小要在进程启动前定好，这里固定为 4 */
async function startServer() {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../tests/fixtures/serve.ts', import.meta.url))],
    {
      env: {
        ...process.env,
        LESSON_TARGET: target,
        ITERATIONS: '1000000',
        UV_THREADPOOL_SIZE: '4',
      },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const port = await new Promise<number>((resolve, reject) => {
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^port (\d+)$/.exec(line);
      if (match) resolve(Number(match[1]));
    });
    child.on('exit', () => reject(new Error('server.ts 没能启动，错误见上面的输出')));
  });
  return { port, stop: () => child.kill() };
}

function call(port: number, method: string, path: string, body?: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, agent: false }, (res) => {
      res.resume().on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

console.log('第一幕：线程池 4 个线程，同时来 8 个算密码哈希的请求，然后有人来读个人资料');
console.log('  起始代码里 8 个哈希占满全部线程，读文件要排在它们后面；限流之后，读文件马上完成');
const server = await startServer();
sceneStart = performance.now();
const hashes = Array.from({ length: 8 }, (_, index) =>
  call(server.port, 'POST', '/api/password', { password: `密码${index}` }).then(() =>
    log(`  ✓ 哈希 #${index + 1} 完成`),
  ),
);
await sleep(30);
log('→ 发出读个人资料的请求');
await call(server.port, 'GET', '/api/profile');
log('✓ 个人资料返回了 ←');
await Promise.all(hashes);
server.stop();

console.log('\n第二幕：createLimiter(2) 依次交 5 个任务（各用 200 毫秒），第 4 个在排队时被取消');
console.log('  正确的执行器：同时最多 2 个，先来先做；第 4 个不会开始，它的位置给了第 5 个');
sceneStart = performance.now();
const limiter = createLimiter(2);
const controller = new AbortController();
const runs = [1, 2, 3, 4, 5].map((n) =>
  limiter
    .run(
      async () => {
        log(`  任务 ${n} 开始（正在执行 ${limiter.active} 个，排队 ${limiter.pending} 个）`);
        await sleep(200);
        return n;
      },
      n === 4 ? { signal: controller.signal } : {},
    )
    .then(
      () => log(`  任务 ${n} 完成`),
      (error: unknown) =>
        log(`  任务 ${n} 被拒绝：${error instanceof Error ? error.message : String(error)}`),
    ),
);
await sleep(50);
log('→ 取消任务 4');
controller.abort(new Error('用户关掉了页面'));
await Promise.all(runs);
