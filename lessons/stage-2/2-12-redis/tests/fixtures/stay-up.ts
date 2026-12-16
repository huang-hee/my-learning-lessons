// 判题用的子进程：用被测代码的 createRedis 连上 Redis，之后连接被断开，进程也不能退出。
// 参数：被测代码目录、连接地址。每次连上（包括断开后重新连上）打印一行 ready
import { join } from 'node:path';
import type * as RedisModule from '../../solution/src/redis.ts';

const [targetDir, url] = process.argv.slice(2) as [string, string];
const { createRedis } = (await import(join(targetDir, 'src', 'redis.ts'))) as typeof RedisModule;
const client = createRedis(url);
client.on('ready', () => console.log('ready'));
if (client.isReady) console.log('ready');
