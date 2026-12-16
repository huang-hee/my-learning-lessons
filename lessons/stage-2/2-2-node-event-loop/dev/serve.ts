// 示例用：在独立的子进程里启动被测的 server.ts，监控的警告打印到标准输出，监听成功后打印端口。
import { join } from 'node:path';
import type * as ServerModule from '../solution/src/server.ts';

const target = process.env['LESSON_TARGET'];
if (target === undefined) throw new Error('缺少 LESSON_TARGET');
const { createServer } = (await import(join(target, 'src', 'server.ts'))) as typeof ServerModule;

const server = createServer({ warn: (message) => console.log(`warn ${message}`) });
server.listen(0, '127.0.0.1', () => {
  console.log(`port ${(server.address() as { port: number }).port}`);
});
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
