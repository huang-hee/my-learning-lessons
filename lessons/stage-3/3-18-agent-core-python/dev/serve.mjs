import { spawn } from 'node:child_process';
import { record } from './judge-log.mjs';

// 用法：node serve.mjs <命令> [参数…]
// 启动服务，标准错误照常输出，同时逐行记下来，explain.mjs 用它给没满足的要求附上服务端的异常。
// 服务怎么退出，这个进程就怎么退出：契约测试靠它说明「你的服务在判题过程中退出了」。

const [command, ...args] = process.argv.slice(2);
const service = spawn(command, args, { stdio: ['ignore', 'inherit', 'pipe'] });
const owner = { service: process.pid, worker: process.ppid };

// 契约测试把信号发给整个进程组，服务也会收到。这里只等它自己退出
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const wait = () => {};
for (const signal of signals) process.on(signal, wait);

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
service.once('close', (code, signal) => {
  if (rest !== '') record({ ...owner, line: rest });
  if (signal === null) {
    process.exitCode = code;
    return;
  }
  // 被信号结束时没有退出码，用同一个信号结束自己，信号名才传得出去
  for (const name of signals) process.off(name, wait);
  process.kill(process.pid, signal);
});
