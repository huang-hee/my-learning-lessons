// 把联调时最常见的几种失败各造一次，看应用这边收到的是什么
import * as flow from '../solution/src/index.ts';
import { createAgent, next } from '../solution/src/agent.ts';
import { openLab } from '../solution/src/lab.ts';
import type { Client } from '../solution/src/protocol.ts';

const lab = await openLab(flow);
const config = lab.clients.get('travel')!;
// #region on-refused
let refused = '';
const client: Client = {
  ...config,
  provider: await flow.discover(config),
  onRefused: (reason) => (refused = reason),
};
// #endregion on-refused

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
async function show(label: string, run: () => Promise<unknown>) {
  const result = await run().then(
    (value) => (value === null ? `返回 null：登录被拒，原因 ${refused}` : '成功'),
    (error: unknown) => `抛出：${message(error)}`,
  );
  console.log(`${label}\n   ${result}`);
}

/** 用给定的配置走到回调，再换令牌 */
async function login(changed: Client, redirected = changed) {
  const { url, attempt } = flow.begin(changed);
  const agent = createAgent(lab.origins);
  const authorize = await agent.request(url);
  if (authorize.status === 400) throw new Error(`授权端点 400 ${await authorize.text()}`);
  const confirmed = await agent.request(`${lab.idp}/idp/confirm`, { method: 'POST' });
  return flow.complete(redirected, attempt, next(confirmed).searchParams);
}

await show('回调地址多了一个斜杠', () => login({ ...client, callback: `${client.callback}/` }));
await show('客户端密钥抄错了', () => login({ ...client, secret: 'wrong' }));
await show('换令牌时的回调地址和授权时不一样', () =>
  login(client, { ...client, callback: 'https://travel.example.com/callback' }),
);
await show('本机时钟慢了 5 分钟', () =>
  login(client, { ...client, now: () => lab.now() - 300_000 }),
);
await show('签发者漏了路径', () => flow.discover({ ...config, issuer: lab.idp }));
await lab.close();
