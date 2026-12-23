import { spawn } from 'node:child_process';
import { record } from './judge-log.mjs';

// 用法：node serve.mjs <服务程序>
// 启动服务，标准错误照常输出，同时逐行记下来；服务没有收到信号就退出时，记下退出码。
// explain.mjs 用这些记录说明要求为什么没满足。

const [command, ...args] = process.argv.slice(2);
const service = spawn(command, args, { stdio: ['ignore', 'inherit', 'pipe'] });
const owner = { service: process.pid, worker: process.ppid };

// 契约测试把信号发给整个进程组，服务也会收到。这里只等它自己退出
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => (stopping = true));

let rest = '';
service.stderr.setEncoding('utf8').on('data', (text) => {
  process.stderr.write(text);
  const lines = (rest + text).split('\n');
  rest = lines.pop();
  if (lines.length > 0) record(...lines.map((line) => ({ ...owner, line })));
});
service.once('error', (error) => {
  console.error(`无法启动 ${command}：${error.message}`);
  process.exit(1);
});
service.once('exit', (code, signal) => {
  if (!stopping) record({ ...owner, exit: { code, signal } });
});
service.once('close', (code, signal) => {
  if (rest !== '') record({ ...owner, line: rest });
  process.exitCode = code ?? (signal === null ? 1 : 128);
});
