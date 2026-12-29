// 登出时的几种边界情况各造一次：没有东西可撤、撤销失败、通知里的 sid 对不上会话
import * as flow from '../solution/src/index.ts';
import { createAgent, signIn } from '../solution/src/agent.ts';
import { json } from '../solution/src/http.ts';
import { openLab } from '../solution/src/lab.ts';
import type { LabOptions } from '../solution/src/lab.ts';

type Lab = Awaited<ReturnType<typeof openLab>>;
const subject = 'employee-demo-42';

/** 每个应答的 Cache-Control */
const caching: (string | null)[] = [];

/** 登录差旅，交给 run 去登出，再看会话还在不在、应用有没有记下错误 */
async function show(
  label: string,
  run: (lab: Lab, logout: () => Promise<Response>) => Promise<Response>,
  options: LabOptions = {},
  used = flow,
) {
  const lab = await openLab(used, options);
  const travel = `${lab.apps}/travel`;
  const agent = createAgent(lab.origins);
  await signIn(agent, `${travel}/login`, lab.idp);
  const response = await run(lab, () => agent.request(`${travel}/logout`, { method: 'POST' }));
  const me = await agent.request(`${travel}/me`);
  console.log(`${label}｜会话=${me.status}\n   ${response.status} ${await response.text()}`);
  for (const problem of lab.problems) console.log(`   应用记下：${(problem as Error).message}`);
  caching.push(response.headers.get('cache-control'));
  await lab.close();
}

/** 身份方给差旅发一份登出通知 */
async function notify(lab: Lab, claims: { sub?: string; sid?: string }) {
  const body = new URLSearchParams({
    logout_token: await lab.provider.logoutToken('travel', claims),
  });
  return fetch(`${lab.apps}/travel/backchannel-logout`, { method: 'POST', body });
}

console.log('员工在差旅点登出');
await show('有刷新令牌，也有撤销端点', (_, logout) => logout());
await show('身份方没给刷新令牌', (_, logout) => logout(), {
  tokenResponse: (body) => ({ ...body, refresh_token: undefined }),
});
await show(
  '身份方没有撤销端点',
  (_, logout) => logout(),
  {},
  {
    ...flow,
    discover: async (config) => ({
      ...(await flow.discover(config)),
      revocationEndpoint: undefined,
    }),
  },
);
await show('撤销端点出错', (lab, logout) => {
  lab.provider.control.revokeFault = () => json({ error: 'temporarily_unavailable' }, 503);
  return logout();
});
await show('已经登出了，又点一次', async (_, logout) => {
  await logout();
  return logout();
});

console.log('身份方发来登出通知');
await show('通知只带 sub', (lab) => notify(lab, { sub: subject }));
const withoutSid: LabOptions = { idTokenClaims: (all) => ({ ...all, sid: undefined }) };
await show(
  'ID Token 没有 sid，通知带 sub 和 sid',
  (lab) => notify(lab, { sub: subject, sid: 's-1' }),
  withoutSid,
);
await show('ID Token 没有 sid，通知只带 sid', (lab) => notify(lab, { sid: 's-1' }), withoutSid);
await show('通知只带 sid，是另一次登录的，会话早就不在了', (lab) => notify(lab, { sid: 's-1' }));

/** 每次登录的 sid，按登录的先后 */
const sids: string[] = [];
await show(
  '两台设备：电脑已经登出，手机还在用，通知带 sub 和电脑的 sid',
  async (lab) => {
    const laptop = createAgent(lab.origins);
    await signIn(laptop, `${lab.apps}/travel/login`, lab.idp);
    await laptop.request(`${lab.apps}/travel/logout`, { method: 'POST' });
    return notify(lab, { sub: subject, sid: String(sids.at(-1)) });
  },
  {
    idTokenClaims: (all) => {
      sids.push(String(all['sid']));
      return all;
    },
  },
);

const uncached = caching.filter((value) => value === 'no-store');
console.log(`${caching.length} 个应答，${uncached.length} 个带 Cache-Control: no-store`);
