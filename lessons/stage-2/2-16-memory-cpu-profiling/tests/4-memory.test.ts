import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, test } from 'vitest';
import { check, target } from './support.ts';

interface Run {
  heap: number[];
  listeners: number;
  error?: string;
}

let run: Run;

// 在单独的进程里跑：堆上限固定、能手动触发回收，不受判题进程里别的东西干扰
beforeAll(async () => {
  const fixture = fileURLToPath(new URL('fixtures/memory-run.ts', import.meta.url));
  const child = spawn(
    process.execPath,
    ['--expose-gc', '--max-old-space-size=192', fixture, target],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  const last = out.trim().split('\n').at(-1) ?? '';
  try {
    run = JSON.parse(last) as Run;
  } catch {
    run = {
      heap: [],
      listeners: -1,
      error: `退出码 ${code}：${err
        .split('\n')
        .filter((l) => !l.includes('Warning') && l.trim() !== '')
        .slice(0, 3)
        .join(' ')}`,
    };
  }
}, 120_000);

const MB = 1024 * 1024;

test('反复请求之后堆不再增长：强制回收后，处理 2N 次和 N 次时的堆大小差不多', () => {
  check(
    run.error === undefined && run.heap.length === 3,
    '测量用的子进程没能跑完，代码在处理请求时出错了。',
    '跑完热身、N 次、2N 次三轮',
    run.error ?? `只量到 ${run.heap.length} 个数`,
  );
  const [, afterN, after2N] = run.heap as [number, number, number];
  const growth = after2N - afterN;
  const hint =
    run.listeners > 0 ? `；这时 settings 上还挂着 ${run.listeners} 个 change 监听器` : '';
  check(
    growth < 1.5 * MB,
    `热身后再处理 1000 次请求，回收之后堆又多了 ${(growth / MB).toFixed(1)} MB：还有东西在随请求累积${hint}。`,
    '后 1000 次请求带来的堆增长小于 1.5 MB',
    `N 次后 ${(afterN / MB).toFixed(1)} MB，2N 次后 ${(after2N / MB).toFixed(1)} MB`,
  );
});
