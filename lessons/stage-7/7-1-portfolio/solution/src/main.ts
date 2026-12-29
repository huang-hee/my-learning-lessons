import type { AddressInfo } from 'node:net';
import { EventLog } from './event-log.ts';
import { createRelay } from './relay.ts';

const log = new EventLog(1000);
const server = createRelay(log);

server.listen(Number(process.env['PORT'] ?? 0), '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  console.log(`网关已启动：http://127.0.0.1:${port}/events`);
});

let step = 0;
setInterval(() => log.append(`第 ${++step} 步完成`), 500);
