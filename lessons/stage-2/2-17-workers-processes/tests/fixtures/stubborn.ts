// 判题用的「不听话」的子进程：忽略 SIGTERM，再开一个同样忽略 SIGTERM 的孙进程，两个进程号写进参数给的文件。
// 默认一直不退出；带上 --exit 时开完孙进程自己马上退出，孙进程留在后台。
// 第二个参数是判题进程的进程号，它不在了这两个进程都自己退出。
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { guard, guardCode } from './guard.ts';

const [pidFile, ownerArg, mode] = process.argv.slice(2);
const owner = Number(ownerArg);
guard(owner);
const code = `${guardCode(owner)} process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);`;
const grandchild = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
process.on('SIGTERM', () => {});
writeFileSync(pidFile!, `${process.pid} ${grandchild.pid}`);
if (mode === '--exit') {
  console.log('开了一个孙进程，自己先退出');
  process.exit(0);
}
console.log('已经开始，不会自己结束');
setInterval(() => {}, 1000);
