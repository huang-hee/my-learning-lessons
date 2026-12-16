// node examples/basics.ts：五种常用类型、过期、单线程执行命令
import { sleep, startExampleRedis } from './support.ts';

const redis = await startExampleRedis();
const client = await redis.connect();
console.log(`临时 Redis ${redis.version}，地址形如 redis://:<随机密码>@127.0.0.1:<端口>`);

// region types
console.log('① 五种常用类型');
const first = await client.incr('views:ses_1');
console.log(`   字符串 INCR 计数：${first} → ${await client.incr('views:ses_1')}`);
await client.hSet('bucket:user_1', { tokens: '4.5', ts: '1700000000000' });
console.log(`   哈希 HGETALL：${JSON.stringify(await client.hGetAll('bucket:user_1'))}`);
await client.rPush('recent:user_1', ['ses_1', 'ses_2', 'ses_3']);
console.log(`   列表 LRANGE：${JSON.stringify(await client.lRange('recent:user_1', 0, -1))}`);
await client.sAdd('online', ['user_1', 'user_2', 'user_1']);
console.log(
  `   集合 SMEMBERS（重复的只留一个）：${JSON.stringify(await client.sMembers('online'))}`,
);
await client.zAdd('rank', [
  { score: 50, value: 'user_1' },
  { score: 30, value: 'user_2' },
]);
console.log(
  `   有序集合 ZRANGE（按分数从小到大）：${JSON.stringify(await client.zRange('rank', 0, -1))}`,
);
// endregion types

// region expire
console.log('② 过期：SET 时带 PX 100，100 毫秒后键自己消失');
await client.set('ticket:abc', 'user_1', { expiration: { type: 'PX', value: 100 } });
console.log(
  `   刚写入：PTTL=${await client.pTTL('ticket:abc')}，GET=${await client.get('ticket:abc')}`,
);
await sleep(150);
console.log(
  `   150 毫秒后：PTTL=${await client.pTTL('ticket:abc')}，GET=${await client.get('ticket:abc')}`,
);
console.log(`   没设过期的键：PTTL=${await client.pTTL('views:ses_1')}`);
// endregion expire

// region single-thread
console.log('③ 单线程：一条慢命令执行时，别的连接的命令都要排队');
const other = await redis.connect();
let started = performance.now();
await other.ping();
console.log(`   平时 PING 一次：${(performance.now() - started).toFixed(1)} 毫秒`);
// 一段空转的 Lua 脚本，模拟一条很慢的命令
const slow = client.eval('local i = 0 while i < 30000000 do i = i + 1 end return i', {});
await sleep(20);
started = performance.now();
await other.ping();
console.log(`   慢脚本执行期间 PING 一次：${(performance.now() - started).toFixed(1)} 毫秒`);
await slow;
// endregion single-thread

await redis.close();
