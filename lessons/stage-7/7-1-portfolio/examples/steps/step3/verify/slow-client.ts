import { EventLog } from '../src/event-log.ts';
import { createRelay } from '../src/relay.ts';
import { connect, listen, readEvents } from './client.ts';

const KEPT = 100;
const TOTAL = 400;
const log = new EventLog(KEPT);
const server = createRelay(log);
const base = await listen(server);

const fast = await connect(base);
// 连上以后一个字节都不读，像信号断了却没有关掉的手机
await connect(base);
const before = log.subscribers;

// 每条约 90 KB，操作系统的缓冲区很快就满。快客户端收到一条，才产生下一条
const text = '字'.repeat(30_000);
for (let index = 0; index < 10; index += 1) log.append(text);
let received = 0;
for await (const event of readEvents(fast)) {
  received += 1;
  if (event.seq === TOTAL) break;
  log.append(text);
}
const dropped = before - log.subscribers;
server.closeAllConnections();
server.close();

console.log(`快客户端收到 ${received} 条`);
console.log(`落后超过 ${KEPT} 条的连接断开了 ${dropped} 个`);
if (received !== TOTAL || dropped !== 1) process.exitCode = 1;
