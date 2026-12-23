// 启动工单台和假的身份提供方，留着给浏览器打开。按 Ctrl+C 结束。
import { once } from 'node:events';
import { startServers } from './servers.mjs';

const { issuer, site, stop } = await startServers({
  idpPort: 9400,
  port: 8080,
  showLogs: true,
});
console.log(`\n工单台：${site}`);
console.log(`身份提供方：${issuer}`);
console.log('下面是工单台的日志，按 Ctrl+C 结束\n');
await once(process, 'SIGINT');
await stop();
