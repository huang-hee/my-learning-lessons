// 1.2 示例：用本地服务演示并发上限、超时与失败、整体取消。
// pnpm lesson demo 1.2 运行参考答案；加 --mine 运行 workspace 里自己的代码。
// 左边的时间从每一幕开始算；「服务端」开头的行由本地服务打印，方块数是服务端同时在处理的请求数。
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type * as PoolModule from '../solution/src/pool.ts';
import { startServer, type LocalServer, type ServerEvent } from './server.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { createPool } = (await import(join(target, 'src', 'pool.ts'))) as typeof PoolModule;
const SCENE_LIMIT = 5000; // 每一幕最多等 5 秒：没有超时或取消的代码会一直卡住

let sceneStart = performance.now();
let quiet = false;
const log = (text: string) =>
  console.log(`[${((performance.now() - sceneStart) / 1000).toFixed(2).padStart(5)}s] ${text}`);

function onEvent(event: ServerEvent) {
  if (quiet) return;
  const label = { start: '→ 收到', finish: '✓ 响应', disconnect: '✗ 断开' }[event.kind];
  const status = event.status === undefined ? '' : ` ${event.status}`;
  log(
    `服务端 ${label} ${event.path.padEnd(18)}${status.padEnd(4)} 进行中 ${event.active} ${'■'.repeat(event.active)}`,
  );
}

function request(server: LocalServer, path: string): PoolModule.Task<string> {
  return async (signal) => {
    const response = await fetch(server.url(path), { signal });
    if (!response.ok) throw new Error(`服务端返回 ${response.status}`);
    return response.text();
  };
}

function describe(result: PoolModule.TaskResult<string>): string {
  switch (result.status) {
    case 'fulfilled':
      return `成功：${result.value}`;
    case 'error':
      return `出错：${result.error instanceof Error ? result.error.message : String(result.error)}`;
    case 'timeout':
      return '超时';
    case 'aborted':
      return '已取消';
  }
}

async function scene(title: string, note: string, act: (server: LocalServer) => Promise<string[]>) {
  console.log(`\n${title}`);
  console.log(`  ${note}`);
  const server = await startServer({ onEvent });
  sceneStart = performance.now();
  const outcome = await Promise.race([act(server), sleep(SCENE_LIMIT, null)]);
  if (outcome === null) {
    log(
      `调用方：${SCENE_LIMIT / 1000} 秒了 run 还没结束，跳过这一幕（有请求一直不响应，超时或取消没有起作用）`,
    );
  } else {
    log(`调用方：run 返回，用时 ${((performance.now() - sceneStart) / 1000).toFixed(2)} 秒`);
    await sleep(100); // 连接断开的消息传到服务端要一点时间
    console.log('  结果（按输入顺序）：');
    outcome.forEach((line, index) => console.log(`    ${index + 1}. ${line}`));
  }
  console.log(`  服务端还在进行的请求：${server.active()} 个`);
  quiet = true; // 收场时断开的连接不打印
  await server.close();
  await sleep(50);
  quiet = false;
}

await scene(
  '① 并发上限：8 个请求，每个 0.2～0.5 秒，最多同时 3 个',
  '看「进行中」一列：始终不超过 3；前面的请求一结束，下一个马上补上。',
  async (server) => {
    const delays = [500, 200, 400, 300, 200, 500, 300, 200];
    const pool = createPool({ concurrency: 3, timeoutMs: 2000 });
    const results = await pool.run(
      delays.map((ms, index) => request(server, `/delay/${ms}?n=${index + 1}`)),
    );
    return results.map(describe);
  },
);

await scene(
  '② 超时与失败：4 个请求，最多同时 2 个，每个最多 0.3 秒',
  '/hang 一直不响应：0.3 秒时它的连接被断开，结果是「超时」；返回 500 的记成「出错」，互不影响。',
  async (server) => {
    const pool = createPool({ concurrency: 2, timeoutMs: 300 });
    const paths = ['/delay/100', '/hang', '/status/500', '/delay/150'];
    const results = await pool.run(paths.map((path) => request(server, path)));
    return results.map(describe);
  },
);

await scene(
  '③ 取消：6 个一直不响应的请求，最多同时 3 个，0.8 秒后取消整批',
  '正确的实现：进行中的 3 个连接马上断开，没开始的 3 个不会发出，6 个结果都是「已取消」。',
  async (server) => {
    const pool = createPool({ concurrency: 3, timeoutMs: 10_000 });
    const controller = new AbortController();
    setTimeout(() => {
      log('调用方：取消整批');
      controller.abort(new Error('用户点了停止'));
    }, 800);
    const paths = Array.from({ length: 6 }, (_, index) => `/hang?n=${index + 1}`);
    const results = await pool.run(
      paths.map((path) => request(server, path)),
      { signal: controller.signal },
    );
    return results.map(describe);
  },
);
