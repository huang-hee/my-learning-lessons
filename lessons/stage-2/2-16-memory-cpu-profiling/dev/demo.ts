// 2.16 示例：用你的代码量内存趋势、对比两张堆快照、看截断上下文占住主线程多久。
// pnpm lesson demo 2.16 运行参考答案；加 --mine 运行 workspace 里自己的代码。
// 堆快照写在系统临时目录，示例结束时删掉；数字取决于机器和 Node 版本。

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type * as LoopModule from '../solution/src/loop-monitor.ts';
import type * as MessagesModule from '../solution/src/messages.ts';
import type * as TokensModule from '../solution/src/tokens.ts';
import { countByConstructor } from './heap-summary.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1).padStart(5)} MB`;

// region child
const child = spawn(
  process.execPath,
  ['--expose-gc', fileURLToPath(new URL('demo-child.ts', import.meta.url)), target],
  { stdio: ['pipe', 'pipe', 'ignore'] },
);
const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
async function ask<T>(command: object): Promise<T> {
  child.stdin.write(`${JSON.stringify(command)}\n`);
  const { value, done } = await replies.next();
  if (done === true) throw new Error('子进程提前退出了，代码可能在处理请求时出错');
  return JSON.parse(value) as T;
}
interface Measure {
  raw: number;
  heapUsed: number;
  rss: number;
  listeners: number;
}
// endregion child

const dir = mkdtempSync(join(tmpdir(), 'lesson-2-16-'));
try {
  console.log('第一幕：每处理 500 次请求量一次内存（heapUsed 先看回收前，再看强制回收后）');
  await ask({ run: 200 });
  const first = await ask<Measure>({ measure: true });
  console.log(
    `  热身 200 次      回收前 ${mb(first.raw)}  回收后 ${mb(first.heapUsed)}  rss ${mb(first.rss)}  监听器 ${first.listeners}`,
  );
  for (let round = 1; round <= 3; round += 1) {
    await ask({ run: 500 });
    const m = await ask<Measure>({ measure: true });
    console.log(
      `  再处理 500 次    回收前 ${mb(m.raw)}  回收后 ${mb(m.heapUsed)}  rss ${mb(m.rss)}  监听器 ${m.listeners}`,
    );
  }

  console.log('\n第二幕：拍两张堆快照，中间处理 500 次请求，看哪些构造函数的对象多了');
  const before = (await ask<{ file: string }>({ snapshot: join(dir, 'before.heapsnapshot') })).file;
  await ask({ run: 500 });
  const after = (await ask<{ file: string }>({ snapshot: join(dir, 'after.heapsnapshot') })).file;
  console.log(`  快照文件 ${mb(statSync(before).size).trim()}、${mb(statSync(after).size).trim()}`);
  const a = countByConstructor(before);
  const b = countByConstructor(after);
  const delta = [...b]
    .map(([name, count]) => ({ name, count, delta: count - (a.get(name) ?? 0) }))
    .sort((x, y) => y.delta - x.delta)
    .slice(0, 5);
  for (const { name, count, delta: d } of delta) {
    console.log(
      `  ${name.padEnd(24)} 现在 ${String(count).padStart(6)} 个，多了 ${String(d).padStart(5)} 个`,
    );
  }
} finally {
  child.stdin.end();
  rmSync(dir, { recursive: true, force: true }); // 快照里有用户的消息原文，用完就删
}

console.log('\n第三幕：截断 2000 条历史，主线程被占住多久');
const { fitToContext } = (await import(join(target, 'src', 'tokens.ts'))) as typeof TokensModule;
const { getHistory } = (await import(join(target, 'src', 'messages.ts'))) as typeof MessagesModule;
const { createLoopMonitor } = (await import(
  join(target, 'src', 'loop-monitor.ts')
)) as typeof LoopModule;
const blocked: number[] = [];
const monitor = createLoopMonitor({
  thresholdMs: 50,
  onBlocked: ({ durationMs }) => blocked.push(durationMs),
});
await new Promise((resolve) => setTimeout(resolve, 50));
const history = getHistory(2000);
const started = performance.now();
const kept = fitToContext(history, 20_000);
const spent = performance.now() - started;
await new Promise((resolve) => setTimeout(resolve, 50));
monitor.stop();
console.log(`  留下 ${kept.length} 条，用时 ${spent.toFixed(0)} 毫秒`);
console.log(
  blocked.length === 0
    ? '  监控没发现超过 50 毫秒的阻塞'
    : `  ⚠ 监控发现事件循环被阻塞了约 ${Math.round(Math.max(...blocked))} 毫秒：这段时间里所有请求都在等`,
);
