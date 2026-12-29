import { EventLog } from '../src/event-log.ts';
import { createRelay } from '../src/relay.ts';
import { connect, listen, readEvents } from './client.ts';

const TOTAL = 200;
const log = new EventLog(1000);
const server = createRelay(log);
const base = await listen(server);

// 一半事件在第一次连接之前就有了，另一半在读的过程中陆续产生
for (let index = 0; index < TOTAL / 2; index += 1) log.append('之前就有的');
const timer = setInterval(() => log.append('刚产生的'), 1);

const received: number[] = [];
const cuts = [30, 90, 150];
for (const until of [...cuts, TOTAL]) {
  for await (const event of readEvents(await connect(base, received.at(-1) ?? 0))) {
    received.push(event.seq);
    if (event.seq >= until) break;
  }
}
clearInterval(timer);
server.closeAllConnections();
server.close();

const repeated = received.length - new Set(received).size;
const missing = TOTAL - new Set(received).size;
console.log(
  `断线 ${cuts.length} 次，收到 ${received.length} 条，重复 ${repeated} 条，漏掉 ${missing} 条`,
);
if (repeated !== 0 || missing !== 0) process.exitCode = 1;
