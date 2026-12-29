/** 回答算完了，响应却丢在路上。提问自动重试会怎样？node examples/lost-reply.ts */
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// #region billing
let charged = 0;
const server = createServer((request, response) => {
  request.resume();
  charged += 1; // 模型已经回答完，费用已经产生
  if (charged === 1) request.socket.destroy();
  else response.end(JSON.stringify({ answer: '650 元' }));
});
// #endregion billing
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// #region ask
const ask = () => fetch(url, { method: 'POST', body: '{"question":"过夜能报多少？"}' });
const response = await ask().catch(() => {
  console.log('调用方看到的：连接断开，不知道对方处理了没有');
  return ask();
});
console.log('重试后得到：', await response.text());
console.log('服务端一共算了几次：', charged);
// #endregion ask
server.close();
server.closeAllConnections();
