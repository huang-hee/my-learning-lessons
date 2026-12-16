// 健康检查只返回 ok，为什么偶尔很慢：同一个进程里每 300 毫秒有一次 200 毫秒的同步计算。
// 比较一次算完和切成小段（每段 5 毫秒，用 setImmediate 让出）时，健康检查的平均、P50、P99、最大耗时。
// 在课程目录 lessons/stage-2/2-2-node-event-loop 下运行：node examples/p99.ts

import { spawn } from 'node:child_process';
import { get, createServer } from 'node:http';
import { createInterface } from 'node:readline';

const mode = process.env['P99_MODE'];

/** 一段要算 ms 毫秒的同步计算（用空转代替，比如序列化一份大 JSON） */
function work(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // 空转
  }
}

// region chunked
/** 同样的计算切成每段 sliceMs 毫秒，段与段之间用 setImmediate 让出，让 I/O 回调插进来 */
async function workInChunks(ms: number, sliceMs: number): Promise<void> {
  for (let done = 0; done < ms; done += sliceMs) {
    work(Math.min(sliceMs, ms - done));
    await new Promise((resolve) => setImmediate(resolve));
  }
}
// endregion chunked

if (mode !== undefined) {
  // 子进程：服务和后台计算在同一个进程里
  const server = createServer((_req, res) => res.end('ok'));
  server.listen(0, '127.0.0.1', () => {
    console.log((server.address() as { port: number }).port);
  });
  setInterval(() => {
    if (mode === 'block') work(200);
    else void workInChunks(200, 5);
  }, 300).unref();
  process.stdin.resume().on('end', () => process.exit(0));
} else {
  // region measure
  async function measure(childMode: string): Promise<number[]> {
    const child = spawn(process.execPath, [import.meta.filename], {
      env: { ...process.env, P99_MODE: childMode },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const port = await new Promise<string>((resolve) => {
      createInterface({ input: child.stdout }).once('line', resolve);
    });
    // 每 10 毫秒发一个健康检查，一共 2 秒，记下每个用了多久
    const latencies = await Promise.all(
      Array.from(
        { length: 200 },
        (_, index) =>
          new Promise<number>((resolve) => {
            setTimeout(() => {
              const start = performance.now();
              get({ host: '127.0.0.1', port, path: '/healthz', agent: false }, (res) => {
                res.resume().on('end', () => resolve(performance.now() - start));
              });
            }, index * 10);
          }),
      ),
    );
    child.stdin.end();
    return latencies.sort((a, b) => a - b);
  }
  // endregion measure

  const at = (sorted: number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1]!;
  const ms = (value: number) => value.toFixed(1).padStart(6);
  console.log('健康检查 200 次的耗时（毫秒）     平均    P50    P99    最大');
  for (const [label, childMode] of [
    ['一次算完 200 毫秒', 'block'],
    ['切成 5 毫秒一段', 'chunk'],
  ] as const) {
    const sorted = await measure(childMode);
    const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
    console.log(
      `${label.padEnd(26)}${ms(mean)} ${ms(at(sorted, 50))} ${ms(at(sorted, 99))} ${ms(sorted.at(-1)!)}`,
    );
  }
}
