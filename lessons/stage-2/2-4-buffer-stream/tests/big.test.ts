import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { beforeAll, test } from 'vitest';
import { exportFile, fail } from './support.ts';

/**
 * 子进程只给 64 MB 的堆，导出约 300 MB 的日志。数据在子进程里边生成边读，不落盘。
 * 子进程要跑几秒（线上机器更慢），放在 beforeAll 里，给足时间。
 */
const HEAP_MB = 64;
const DATA_MB = 300;
const BUFFER_LIMIT_MB = 64;

interface BigResult {
  bytes: number;
  seconds: number;
  stats: { lines: number; exported: number; filtered: number; badLines: number };
  expected: { lines: number; exported: number; badLines: number };
  peak: { rss: number; heapUsed: number; arrayBuffers: number };
}

let outcome: {
  result?: BigResult;
  exitCode: number | null;
  signal: string | null;
  stderr: string;
  timedOut: boolean;
};

beforeAll(async () => {
  outcome = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        `--max-old-space-size=${HEAP_MB}`,
        join(import.meta.dirname, '..', 'dev', 'big-export.ts'),
        exportFile,
        String(DATA_MB),
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    // 线上机器慢 3～5 倍，本机几秒，给到 150 秒。记下是不是判题杀的：被系统杀掉也是 SIGKILL
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 150_000);
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      let result: BigResult | undefined;
      try {
        result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as BigResult;
      } catch {
        result = undefined;
      }
      resolve({ result, exitCode, signal, stderr, timedOut });
    });
  });
}, 180_000);

/** 崩溃时 stderr 末尾是原生调用栈，对读者没用：优先摘出说明原因的那一行 */
function describeStderr(stderr: string): string {
  const lines = stderr.trim().split('\n');
  const reason = lines.find((line) => /FATAL ERROR|Reached heap limit|^\w*Error\b/.test(line));
  if (reason !== undefined) return `出错原因：${reason.trim()}`;
  return `输出的最后几行：${lines.slice(-4).join(' / ') || '（没有）'}`;
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;

test(`在 ${HEAP_MB} MB 堆上限的子进程里导出约 ${DATA_MB} MB 数据，Buffer 内存不跟着数据量涨`, () => {
  const { result, exitCode, signal, stderr, timedOut } = outcome;
  if (result === undefined) {
    const outOfMemory = /heap out of memory|Reached heap limit|Invalid string length/i.test(stderr);
    fail(
      outOfMemory
        ? `子进程内存不够，崩溃了：把整份日志读进来再处理，数据一大就装不下。要边读边处理，一片处理完再读下一片`
        : timedOut
          ? '150 秒内子进程没有导出完'
          : signal === 'SIGKILL'
            ? '子进程被系统杀掉了，多半是内存不够：整份读进来再处理时，内存会涨到 GB 级。要边读边处理，一片处理完再读下一片'
            : '子进程没有正常导出完',
      `只用 ${HEAP_MB} MB 的堆也能导出完`,
      `退出码 ${exitCode}${signal === null ? '' : `，信号 ${signal}`}；${describeStderr(stderr)}`,
    );
  }
  const { stats, expected, peak } = result;
  if (
    stats.lines !== expected.lines ||
    stats.exported !== expected.exported ||
    stats.badLines !== expected.badLines
  ) {
    fail(
      '大文件导完了，统计却对不上：可能是切片边界上的行处理错了',
      `lines ${expected.lines}，exported ${expected.exported}，坏行 ${expected.badLines} 个`,
      `lines ${stats.lines}，exported ${stats.exported}，坏行 ${stats.badLines} 个`,
    );
  }
  if (peak.arrayBuffers > BUFFER_LIMIT_MB * 1024 * 1024) {
    fail(
      'Buffer 占的内存跟着数据量涨：Buffer 的内存不在 V8 的堆里，堆上限管不住它，heapUsed 也看不出来，要看 arrayBuffers。多半是先把所有片收进数组、最后才处理',
      `arrayBuffers 的峰值不超过 ${BUFFER_LIMIT_MB} MB`,
      `arrayBuffers 的峰值是 ${mb(peak.arrayBuffers)}（数据一共 ${mb(result.bytes)}）`,
    );
  }
});
