/**
 * node run-until.ts <毫秒> <脚本> [参数…]：运行脚本，到时间还没结束就连它启动的进程一起结束，退出码 124。
 *
 * 单测用 spawnSync 等判题适配器结束，等的时候自己什么都做不了。spawnSync 的 timeout 只结束适配器：
 * 它启动的 Maven、测试进程会留下来，这时已经不在它的进程树上，找不到了。所以隔一层，趁适配器还在时查。
 */
import { spawn } from 'node:child_process';
import { killProcesses, processTree } from '../src/process-tree.ts';

const [limit, ...command] = process.argv.slice(2);
const child = spawn(process.execPath, command, { stdio: 'inherit' });
let expired = false;
const timer = setTimeout(() => {
  expired = true;
  killProcesses(processTree(child.pid!));
  // Windows 上查不到进程树，至少结束适配器自己
  child.kill('SIGKILL');
}, Number(limit));
child.on('exit', (code) => {
  clearTimeout(timer);
  process.exitCode = expired ? 124 : (code ?? 1);
});
