// 判题用：不停地往标准输出写，永远不结束。参数是判题进程的进程号，它不在了就自己退出
import { guard } from './guard.ts';

guard(Number(process.argv[2]));
const line = `${'x'.repeat(1023)}\n`;
const write = () => {
  while (process.stdout.write(line)) {
    // 写到缓冲区满为止
  }
  process.stdout.once('drain', write);
};
write();
