// node examples/check-then-set.ts：两个请求在「读」和「写」之间交错，同一个令牌被取了两次
import { startExampleRedis, type Client } from './support.ts';

const redis = await startExampleRedis();
const a = await redis.connect();
const b = await redis.connect();
const key = 'bucket:user_1';
const step = async (who: string, text: string, run: () => Promise<unknown>) =>
  console.log(`   ${who}  ${text}  →  ${JSON.stringify(await run())}`);

// region interleave
console.log('① 先读再写：桶里只剩 1 个令牌，A、B 两个请求交错执行');
await a.hSet(key, { tokens: '1' });
let seenByA = '';
let seenByB = '';
await step('A', 'HGET tokens', async () => (seenByA = (await a.hGet(key, 'tokens'))!));
await step('B', 'HGET tokens', async () => (seenByB = (await b.hGet(key, 'tokens'))!));
await step('A', `够用，HSET tokens ${Number(seenByA) - 1}`, () =>
  a.hSet(key, 'tokens', String(Number(seenByA) - 1)),
);
await step('B', `够用，HSET tokens ${Number(seenByB) - 1}`, () =>
  b.hSet(key, 'tokens', String(Number(seenByB) - 1)),
);
console.log(`   结果：A、B 都放行了，桶里还剩 ${await a.hGet(key, 'tokens')} 个`);
// endregion interleave

// region watch
console.log('② WATCH 加事务（乐观锁）：读完之后键被别人改过，EXEC 就整个放弃');
await a.hSet(key, { tokens: '1' });
await step('A', 'WATCH bucket:user_1', () => a.watch(key));
await step('A', 'HGET tokens', () => a.hGet(key, 'tokens'));
await step('B', 'HSET tokens 0（B 先取走了）', () => b.hSet(key, 'tokens', '0'));
try {
  await step('A', 'MULTI / HSET tokens 0 / EXEC', () => a.multi().hSet(key, 'tokens', '0').exec());
} catch (error) {
  console.log(`   A  EXEC 被放弃：${(error as Error).constructor.name}，要重新读一遍再试`);
}
// endregion watch

// region lua
console.log('③ Lua 脚本：读、判断、写在 Redis 里一次执行完，中间插不进别的命令');
const TAKE = `
local tokens = tonumber(redis.call('HGET', KEYS[1], 'tokens'))
if tokens >= 1 then
  redis.call('HSET', KEYS[1], 'tokens', tokens - 1)
  return 1
end
return 0
`;
await a.hSet(key, { tokens: '1' });
const take = async (client: Client) => (await client.eval(TAKE, { keys: [key] })) as number;
const [byA, byB] = await Promise.all([take(a), take(b)]);
console.log(
  `   A 得到 ${byA}，B 得到 ${byB}（1 是放行），桶里还剩 ${await a.hGet(key, 'tokens')} 个`,
);
// endregion lua

await redis.close();
