// 客户端读得慢时，服务端一直 response.write，没发出去的数据堆在哪里。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/slow-client.ts
//
// 服务端每 5 毫秒写一个约 16 KB 的事件，共写 200 个（约 3 MB）；客户端连上之后暂停读取，模拟网络很慢或页面卡住。
// 内核的套接字缓冲区能先装下一部分，装满之后 write 返回 false，剩下的数据留在进程内存里。

import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// region server
const payload = `data: ${'x'.repeat(16 * 1024)}\n\n`;
const server = createServer((_, response) => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  let written = 0;
  let refused = 0;
  const timer = setInterval(() => {
    if (!response.write(payload)) refused += 1; // 返回 false 也照样收下数据，只是放进内存排队
    written += 1;
    if (written % 40 === 0) {
      const queuedKb = Math.round(response.writableLength / 1024);
      console.log(
        `写了 ${written} 个事件，write 返回 false ${refused} 次，进程里排队 ${queuedKb} KB`,
      );
    }
    if (written === 200) {
      clearInterval(timer);
      response.destroy();
    }
  }, 5);
});
// endregion server

server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address() as AddressInfo;

// region client
const client = request({ host: '127.0.0.1', port, path: '/' }, (response) => {
  response.pause(); // 不读：数据先塞满客户端和服务端的内核缓冲区，再堆进服务端进程内存
  response.on('error', () => {});
});
client.on('error', () => {});
client.end();
// endregion client

await sleep(1500);
client.destroy();
server.close();
