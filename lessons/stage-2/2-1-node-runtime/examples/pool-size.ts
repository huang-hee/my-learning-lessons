// 调大线程池有没有上限：同样 2 倍核数个 pbkdf2，线程池分别设成 4、核数、2 倍核数，比较总用时，
// 再和「这批哈希一共用掉的 CPU 时间 ÷ 核数」比：核全部用满时，总用时不可能比它更短。
// 线程池大小只能在进程启动前设置，所以每种大小启动一个子进程。
// 在课程目录 lessons/stage-2/2-1-node-runtime 下运行：node examples/pool-size.ts

import { execFileSync } from 'node:child_process';
import { pbkdf2 } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';

const cores = availableParallelism();
const count = cores * 2;

if (process.env['POOL_SIZE_CHILD'] === '1') {
  // region child
  const hash = promisify(pbkdf2);
  await hash('热身', '盐', 1000, 32, 'sha256');
  const start = performance.now();
  const cpuBefore = process.cpuUsage();
  await Promise.all(
    Array.from({ length: count }, () => hash('密码', '盐', 1_000_000, 32, 'sha256')),
  );
  const cpu = process.cpuUsage(cpuBefore); // 所有线程加起来用的 CPU 时间，单位微秒
  const wall = performance.now() - start;
  const bound = (cpu.user + cpu.system) / 1000 / cores;
  console.log(`总共 ${wall.toFixed(0)} 毫秒，CPU 时间 ÷ 核数 = ${bound.toFixed(0)} 毫秒`);
  // endregion child
} else {
  // region parent
  console.log(`本机可用的核：${cores} 个；每次同时发 ${count} 个 pbkdf2`);
  for (const size of [4, cores, count]) {
    const output = execFileSync(process.execPath, [import.meta.filename], {
      env: { ...process.env, POOL_SIZE_CHILD: '1', UV_THREADPOOL_SIZE: String(size) },
      encoding: 'utf8',
    });
    console.log(`   线程池 ${String(size).padStart(2)} 个线程：${output.trim()}`);
  }
  // endregion parent
}
