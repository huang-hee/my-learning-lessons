// 判题用：开一个离开进程组（detached，也就是新会话）、继承了标准输出的孙进程，然后自己退出。
// 孙进程等命令退出后，往标准输出再写一行，之后一直拿着输出管道不放。
// 参数：进程号文件、判题进程的进程号（它不在了孙进程自己退出）。
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { guardCode } from './guard.ts';

const [pidFile, owner] = process.argv.slice(2);
const code = `${guardCode(Number(owner))}
  const fs = require('node:fs');
  const parent = process.ppid;
  fs.writeSync(3, 'ready');
  const wait = setInterval(() => {
    if (process.ppid === parent) return; // 命令还没退出
    clearInterval(wait);
    process.stdout.write('命令退出以后才写的一行\\n');
  }, 5);
  setInterval(() => {}, 1000);`;
const grandchild = spawn(process.execPath, ['-e', code], {
  detached: true,
  stdio: ['ignore', 'inherit', 'ignore', 'pipe'],
});
writeFileSync(pidFile!, String(grandchild.pid));
console.log('命令自己的输出');
// 孙进程启动好了再退出，这样它一定是在命令退出以后才写那一行
grandchild.stdio[3]!.once('data', () => process.exit(0));
