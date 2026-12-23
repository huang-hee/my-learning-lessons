import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { claimTempDir, reclaimLeftovers, removeDir } from '../services/leftovers.ts';

/**
 * 看护进程：启动 Agent 服务，保证启动它的进程（Vite）不在了，服务也一定结束，临时数据目录也一定删掉。
 * 结束的信号是标准输入关闭：Vite 正常退出、Ctrl+C、被强制结束时，操作系统都会关掉这根管道。
 * 它自己被 SIGKILL 时来不及收尾，留下的服务和目录由下一个看护进程按登记收回。
 * 不依赖向它发信号：Windows 上结束进程不会通知它，没法自己收尾。
 * 用法：node supervisor.ts <服务目录>，环境变量原样传给服务；DB_PATH 由这里指定为临时目录里的文件。
 */
const serviceDir = process.argv[2];
if (serviceDir === undefined) {
  console.error('用法：node supervisor.ts <服务目录>');
  process.exit(2);
}

await reclaimLeftovers();
const { root: dataDir, record } = claimTempDir('agent');
const service = spawn(process.execPath, ['src/main.ts'], {
  cwd: serviceDir,
  env: { ...process.env, DB_PATH: join(dataDir, 'agent-core.db') },
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (service.pid !== undefined) record({ server: service.pid });
// 第一行告诉启动方服务的进程号，测试用它确认服务确实结束了
process.stdout.write(`service-pid:${service.pid}\n`);

let stopping = false;
function stop(): void {
  if (stopping) return;
  stopping = true;
  if (service.exitCode !== null || service.signalCode !== null) return;
  service.kill('SIGTERM');
  // 服务按规格 5 秒内退出；超时就强制结束
  setTimeout(() => service.kill('SIGKILL'), 5000).unref();
}

service.on('exit', (code, signal) => {
  // 服务已经退出，数据文件不再被占用，删掉临时目录再退出
  removeDir(dataDir);
  process.exit(stopping ? 0 : (code ?? (signal === null ? 0 : 1)));
});
service.on('error', (error) => {
  console.error(`无法启动 Agent 服务：${error.message}`);
  removeDir(dataDir);
  process.exit(1);
});
process.stdin.on('end', stop);
process.stdin.on('close', stop);
process.stdin.resume();
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
// 终端关闭时也收尾
process.once('SIGHUP', stop);
