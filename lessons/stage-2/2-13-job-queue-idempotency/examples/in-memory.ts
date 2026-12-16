// 把「生成标题」放进内存里异步做：请求立刻返回，可进程一重启，还没做完的就没了。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === 'server') {
  // region in-memory
  // 一个「服务进程」：收到请求就把任务放进数组，返回；后台每 300 毫秒做完一个
  const pending: string[] = [];
  const handle = (sessionId: string) => {
    pending.push(sessionId);
    console.log(`收下 ${sessionId}，立刻返回`);
  };
  setInterval(() => {
    const sessionId = pending.shift();
    if (sessionId !== undefined) console.log(`做完 ${sessionId}`);
  }, 300);
  // endregion in-memory
  for (let i = 1; i <= 5; i += 1) handle(`ses_${i}`);
} else {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'server']);
  const accepted: string[] = [];
  const done: string[] = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    console.log(`   服务进程：${line}`);
    if (line.startsWith('收下')) accepted.push(line);
    if (line.startsWith('做完')) done.push(line);
    // 做完两个的时候发版重启
    if (done.length === 2) child.kill('SIGTERM');
  });
  await once(child, 'exit');
  console.log(
    `服务进程重启了：收下 ${accepted.length} 个，做完 ${done.length} 个，${accepted.length - done.length} 个再也不会做了`,
  );
}
