// 2.17 示例：用你的线程池和命令执行器，看计算挪出主线程的效果、取消、以及安全地运行外部命令。
// pnpm lesson demo 2.17 运行参考答案；加 --mine 运行 workspace 里自己的代码。

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as CommandModule from '../solution/src/run-command.ts';
import type * as PoolModule from '../solution/src/worker-pool.ts';
import type * as SimilarityModule from '../solution/src/similarity-worker.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const load = async <T>(name: string) => (await import(join(target, 'src', name))) as T;
const { createWorkerPool } = await load<typeof PoolModule>('worker-pool.ts');
const { runCommand } = await load<typeof CommandModule>('run-command.ts');
const { handle } = await load<typeof SimilarityModule>('similarity-worker.ts');
const fixtures = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));

const SCENE_LIMIT = 5000;
/** 最多等 SCENE_LIMIT 毫秒：起始代码没有超时，不加限制的话示例会一直卡住 */
async function limited<T>(promise: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>(
    (resolve) => (timer = setTimeout(() => resolve(undefined), SCENE_LIMIT)),
  );
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 一边执行 work，一边用每 10 毫秒一次的定时器量主线程最长被占了多久 */
async function watchMainThread(work: () => Promise<unknown>) {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 10);
    last = now;
  }, 10);
  const start = performance.now();
  await work();
  const total = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 20)); // 让被推迟的那次定时器执行，量到最后一段
  clearInterval(timer);
  return { total, worst };
}

const texts = Array.from({ length: 8 }, (_, i) => ({
  a: `第 ${i} 段对话：你好，请帮我总结这份周报。`.repeat(300),
  b: `第 ${i} 段对话：您好，请帮我整理这份月报。`.repeat(300),
}));

console.log('第一幕：8 对长文本算相似度，主线程最长被占了多久');
const inline = await watchMainThread(() => Promise.resolve(texts.map((pair) => handle(pair))));
console.log(
  `  在主线程上算：总共 ${inline.total.toFixed(0)} 毫秒，主线程最长被占 ${inline.worst.toFixed(0)} 毫秒`,
);
const pool = createWorkerPool({ filename: join(target, 'src', 'similarity-worker.ts'), size: 4 });
const pooled = await watchMainThread(() => Promise.all(texts.map((pair) => pool.run(pair))));
console.log(
  `  交给线程池（4 个线程）：总共 ${pooled.total.toFixed(0)} 毫秒，主线程最长被占 ${pooled.worst.toFixed(0)} 毫秒`,
);

console.log('\n第二幕：一个要算很久的任务，100 毫秒后取消');
const controller = new AbortController();
const huge = { a: '甲乙丙丁'.repeat(2000), b: '乙丙丁戊'.repeat(2000) };
const start = performance.now();
setTimeout(() => controller.abort(new Error('用户点了停止')), 100);
try {
  await pool.run(huge, { signal: controller.signal });
  console.log(`  任务算完了才返回：${(performance.now() - start).toFixed(0)} 毫秒`);
} catch (error) {
  console.log(
    `  ${(performance.now() - start).toFixed(0)} 毫秒时被拒绝：${(error as Error).message}`,
  );
}
await pool.close();
console.log('  线程池已关闭');

console.log('\n第三幕：用 runCommand 运行外部命令');
const limits = { timeoutMs: 1000, maxOutputBytes: 50_000 };
const echoed = await runCommand(
  process.execPath,
  [join(fixtures, 'print-args.ts'), '周报; echo 多出来的一行'],
  limits,
);
console.log(`  参数带分号：命令收到 ${echoed.stdout.trim()}`);
const dir = mkdtempSync(join(tmpdir(), 'demo-2-17-'));
const pidFile = join(dir, 'pids.txt');
const stubborn = await limited(
  runCommand(
    process.execPath,
    [join(fixtures, 'stubborn.ts'), pidFile, String(process.pid)],
    limits,
  ),
);
const pids = readFileSync(pidFile, 'utf8').split(' ').map(Number);
await new Promise((resolve) => setTimeout(resolve, 300));
const alive = pids.filter((pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
});
console.log(
  stubborn
    ? `  不肯退出的命令：timedOut=${stubborn.timedOut}，它和它开出的进程还活着的有 ${alive.length} 个`
    : `  不肯退出的命令：${SCENE_LIMIT / 1000} 秒了 runCommand 还没返回，它和它开出的进程还活着的有 ${alive.length} 个`,
);
for (const pid of alive) process.kill(pid, 'SIGKILL'); // 示例自己收尾，不留进程
rmSync(dir, { recursive: true, force: true });
const flood = await limited(
  runCommand(process.execPath, [join(fixtures, 'flood.ts'), String(process.pid)], limits),
);
console.log(
  flood
    ? `  不停输出的命令：收到 ${Buffer.byteLength(flood.stdout)} 字节，truncated=${flood.truncated}，timedOut=${flood.timedOut}`
    : `  不停输出的命令：${SCENE_LIMIT / 1000} 秒了 runCommand 还没返回`,
);
