// 刷新令牌被偷走之后：轮换怎么让身份方发现，以及应用自己重复提交为什么也会触发它
import * as flow from '../solution/src/index.ts';
import { createAgent, next } from '../solution/src/agent.ts';
import { openLab } from '../solution/src/lab.ts';
import type { Client, Session } from '../solution/src/protocol.ts';

const lab = await openLab(flow);
const config = lab.clients.get('travel')!;
const client: Client = { ...config, provider: await flow.discover(config) };

/** 走完一次登录，直接拿到会话对象，这样能看见里面的刷新令牌 */
async function login() {
  const { url, attempt } = flow.begin(client);
  const agent = createAgent(lab.origins);
  await agent.request(url);
  const confirmed = await agent.request(`${lab.idp}/idp/confirm`, { method: 'POST' });
  const session = await flow.complete(client, attempt, next(confirmed).searchParams);
  if (!session) throw new Error('登录没有成功');
  return session;
}
const outcome = (session: Session | null) => (session ? '换到了新令牌' : 'invalid_grant，被拒');

// #region stolen
const session = await login();
const stolen = session; // 小偷从日志或备份里拿到了这一刻的刷新令牌
lab.advance(31_000);
const renewed = (await flow.renew(client, session))!;
console.log('① 应用正常刷新：换到了新令牌，旧的那枚已经用过');

const withoutSecret = { ...client, secret: 'guess' };
const thief = await flow
  .renew(withoutSecret, stolen)
  .then(outcome, (error: Error) => error.message);
console.log(`② 小偷拿旧令牌来换，没有客户端密钥：${thief}`);
console.log(`③ 小偷连密钥也拿到了，再换一次：${outcome(await flow.renew(client, stolen))}`);
console.log(`   身份方记下的重复使用次数：${lab.metrics.reusedRefreshTokens}`);

lab.advance(31_000);
console.log(`④ 应用拿最新的令牌刷新：${outcome(await flow.renew(client, renewed))}`);
// #endregion stolen

// #region double-submit
const again = await login();
lab.advance(31_000);
const [a, b] = await Promise.all([flow.renew(client, again), flow.renew(client, again)]);
console.log(`⑤ 同一枚令牌并发提交两次：${outcome(a)}；${outcome(b)}`);
lab.advance(31_000);
const winner = (a ?? b)!;
console.log(`   成功的那一份 31 秒后再刷新：${outcome(await flow.renew(client, winner))}`);
// #endregion double-submit
await lab.close();
