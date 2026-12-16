// 启动以后才改 UV_THREADPOOL_SIZE 有没有用：两种设置方式，各同时发 8 个 pbkdf2，看完成时间是否成台阶。
// 在课程目录 lessons/stage-2/2-1-node-runtime 下运行：node examples/late-pool-size.ts

import { execFileSync } from 'node:child_process';
import { pbkdf2 } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const mode = process.env['LATE_MODE'];
if (mode !== undefined) {
  // region child
  if (mode === 'late') {
    await readFile(import.meta.filename); // 线程池已经用过一次
    process.env['UV_THREADPOOL_SIZE'] = '8'; // 这时再改
  }
  const hash = promisify(pbkdf2);
  const start = performance.now();
  const done = await Promise.all(
    Array.from({ length: 8 }, () =>
      hash('密码', '盐', 1_000_000, 32, 'sha256').then(() => performance.now() - start),
    ),
  );
  console.log(
    done
      .sort((a, b) => a - b)
      .map((ms) => ms.toFixed(0).padStart(4))
      .join(''),
  );
  // endregion child
} else {
  const run = (env: Record<string, string>) => {
    const base = { ...process.env };
    delete base['UV_THREADPOOL_SIZE']; // 不受运行这个脚本时的设置影响
    return execFileSync(process.execPath, [import.meta.filename], {
      env: { ...base, ...env },
      encoding: 'utf8',
    }).trim();
  };
  console.log('8 个 pbkdf2 各用了多少毫秒才完成：');
  console.log(
    `  启动命令里设成 8：         ${run({ LATE_MODE: 'start', UV_THREADPOOL_SIZE: '8' })}`,
  );
  console.log(`  用过线程池以后在代码里设： ${run({ LATE_MODE: 'late' })}`);
}
