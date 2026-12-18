import * as flow from './index.ts';
import { createAgent, next, signIn } from './agent.ts';
import { openLab } from './lab.ts';

const lab = await openLab(flow);
const user = createAgent(lab.origins);
const other = createAgent(lab.origins);
const travel = `${lab.apps}/travel`;
const finance = `${lab.apps}/finance`;

try {
  const first = await signIn(user, `${travel}/login`, lab.issuer);
  console.log(`① 差旅登录｜身份方交互=${first.prompted}，应用回调=${first.result.status}`);
  if (first.result.status !== 302) {
    console.log('应用未建立会话。完成练习后重跑，可继续观察刷新和登出。');
  } else {
    const identity = (await (await user.request(next(first.result))).json()) as { subject: string };
    const second = await signIn(user, `${finance}/login`, lab.issuer);
    const isolated = await other.request(`${travel}/me`);
    console.log(
      `② ${identity.subject} 登录财务｜身份方交互=${second.prompted}，财务回调=${second.result.status}，另一实例=${isolated.status}`,
    );

    const before = await user.request(`${travel}/policy`);
    const policy = (await before.json()) as { version: number; nightlyLimit: number };
    console.log(
      `③ 读制度｜HTTP ${before.status}，第 ${policy.version} 版，每晚 ${policy.nightlyLimit} 元`,
    );

    lab.advance(31_000);
    const after = await user.request(`${travel}/policy`);
    console.log(`④ 时钟前进 31 秒｜HTTP ${after.status}，成功刷新次数=${lab.metrics.refreshes}`);

    const loggedOut = await user.request(`${travel}/logout`, { method: 'POST' });
    const travelMe = await user.request(`${travel}/me`);
    const financeMe = await user.request(`${finance}/me`);
    console.log(
      `⑤ 差旅登出｜HTTP ${loggedOut.status}，已撤销刷新凭据=${lab.metrics.revocations}，差旅=${travelMe.status}，财务=${financeMe.status}`,
    );

    const again = await signIn(user, `${travel}/login`, lab.issuer);
    await user.request(`${travel}/logout`, { method: 'POST' });
    await user.request(`${lab.issuer}/idp/signout`, { method: 'POST' });
    const afterIdpLogout = await signIn(user, `${travel}/login`, lab.issuer);
    console.log(
      `⑥ 再登差旅｜身份方退出前交互=${again.prompted}，退出后交互=${afterIdpLogout.prompted}`,
    );
  }
} finally {
  await lab.close();
}
