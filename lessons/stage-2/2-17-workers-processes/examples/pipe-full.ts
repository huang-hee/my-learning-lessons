// 子进程的输出没人读，会怎样：管道的缓冲区满了以后，子进程的写入卡住，一直等到有人读走。
// 在课程目录 lessons/stage-2/2-17-workers-processes 下运行：node examples/pipe-full.ts

import { spawn } from 'node:child_process';

// region pipe
// 子进程往标准输出写 1 MB，每写 16 KB 在标准错误报一次进度
const script = `
  const fs = require('node:fs');
  const chunk = Buffer.alloc(4096, 120);
  for (let written = 4096; written <= 1024 * 1024; written += 4096) {
    fs.writeSync(1, chunk);
    if (written % 16384 === 0) fs.writeSync(2, written + '\\n');
  }
`;
const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pause(); // 父进程先不读标准输出
let written = '0';
child.stderr.on('data', (data: Buffer) => (written = data.toString().trim().split('\n').at(-1)!));

await new Promise((resolve) => setTimeout(resolve, 1000));
console.log(`父进程 1 秒没读：子进程写到 ${written} 字节就停住了`);
child.stdout.resume(); // 开始读
await new Promise((resolve) => child.on('close', resolve));
console.log(`开始读以后：子进程写完了 ${written} 字节，正常退出`);
// endregion pipe
