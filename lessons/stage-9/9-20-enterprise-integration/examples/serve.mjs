// 启动整套服务，留着给浏览器打开。在终端里输入 down、hang、denied、ok 再回车，
// 可以让企业系统停机、卡住、不认密钥、恢复。
import { createInterface } from 'node:readline';
import { run, startStack } from './stack.mjs';

const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
if (built !== 0) process.exit(built);

let stack;
try {
  stack = await startStack({ idpPort: 9400, enterprisePort: 9500, port: 8080 });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(`工作台：${stack.site}`);
console.log(`身份提供方：${stack.issuer}`);
console.log(`企业审批系统：${stack.enterprise.url}，现在是 ok，输入 down、hang、denied、ok 切换`);
console.log('按 Ctrl+C 结束');

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const mode = line.trim();
  if (!['ok', 'down', 'hang', 'denied'].includes(mode)) {
    return console.log('只认识 ok、down、hang、denied');
  }
  stack.enterprise.mode = mode;
  console.log(`企业审批系统：${mode}，到现在一共收到 ${stack.enterprise.calls.length} 次调用`);
});
async function quit() {
  lines.close();
  await stack.stop();
  process.exit(0);
}
// 按 Ctrl+C、用 kill 停、关掉终端窗口，都要把对接服务一起停掉
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, quit);
