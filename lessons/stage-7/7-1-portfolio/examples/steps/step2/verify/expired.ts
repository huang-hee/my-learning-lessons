import { EventLog } from '../src/event-log.ts';
import { createRelay } from '../src/relay.ts';
import { connect, listen } from './client.ts';

const log = new EventLog(100);
for (let index = 0; index < 300; index += 1) log.append('旧事件');
const server = createRelay(log);
const base = await listen(server);

const response = await connect(base, 10);
let body = '';
for await (const chunk of response) body += String(chunk);
server.close();

console.log(`从第 10 条之后续传，日志里最早是第 201 条：返回 ${response.statusCode}，${body}`);
if (response.statusCode !== 410 || body.includes('旧事件')) process.exitCode = 1;
