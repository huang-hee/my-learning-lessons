// 判题用：在独立的子进程里启动被测的 createServer。
// 线程池大小只能在进程启动前用环境变量 UV_THREADPOOL_SIZE 设置，所以不能在判题进程里直接启动。
// 每收到一个请求打印一行 request，判题据此知道请求都已到达；监听成功后打印端口。
import { join } from 'node:path';
import type * as ServerModule from '../../solution/src/server.ts';

const target = process.env['LESSON_TARGET'];
if (target === undefined) throw new Error('缺少 LESSON_TARGET');
const { createServer } = (await import(join(target, 'src', 'server.ts'))) as typeof ServerModule;

const server = createServer({
  profileFile: join(import.meta.dirname, 'profile.json'),
  iterations: Number(process.env['ITERATIONS'] ?? '1000'),
});
server.on('request', () => console.log('request'));
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address !== null && typeof address === 'object') console.log(`port ${address.port}`);
});
// 判题进程关掉标准输入时退出，判题进程意外结束也不会留下这个子进程
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
