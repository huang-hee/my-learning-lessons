import * as flow from './index.ts';
import { createAgent, next, signIn } from './agent.ts';
import { openLab } from './lab.ts';
import { json } from './http.ts';

const lab = await openLab(flow);
const notified = await openLab(flow, { backchannel: true });

try {
  const user = createAgent(lab.origins);
  const other = createAgent(lab.origins);
  const travel = `${lab.apps}/travel`;
  const finance = `${lab.apps}/finance`;
  const status = async (url: string) => (await user.request(url)).status;

  const first = await signIn(user, `${travel}/login?return_to=/travel/policy`, lab.idp);
  console.log(`① 差旅登录｜身份方交互=${first.prompted}，应用回调=${first.result.status}`);
  if (first.result.status !== 302) {
    console.log('应用还没有建立会话，后面几幕要等第 2 步写完。');
    if (lab.problems.length > 0) console.log('应用接住的异常：', lab.problems.at(-1));
  } else {
    const back = next(first.result).pathname;
    const second = await signIn(user, `${finance}/login`, lab.idp);
    const me = (await (await user.request(`${finance}/me`)).json()) as { subject: string };
    const isolated = await other.request(`${travel}/me`);
    console.log(
      `② ${me.subject} 登录财务｜身份方交互=${second.prompted}，财务回调=${second.result.status}，另一个浏览器=${isolated.status}`,
    );

    const before = await user.request(`${travel}/policy`);
    const policy = (await before.json()) as { version: number; nightlyLimit: number };
    console.log(
      `③ 登录后回到 ${back}｜HTTP ${before.status}，第 ${policy.version} 版，每晚 ${policy.nightlyLimit} 元`,
    );

    lab.advance(31_000);
    console.log(
      `④ 时钟前进 31 秒｜读制度=${await status(`${travel}/policy`)}，刷新次数=${lab.metrics.refreshes}`,
    );

    lab.advance(31_000);
    lab.provider.control.tokenFault = () => json({ error: 'temporarily_unavailable' }, 503); // secrets-scan: allow
    const during = await status(`${travel}/policy`);
    const stillSignedIn = await status(`${travel}/me`);
    lab.provider.control.tokenFault = undefined;
    console.log(
      `⑤ 身份方故障｜读制度=${during}，差旅会话=${stillSignedIn}；恢复后读制度=${await status(`${travel}/policy`)}`,
    );

    const loggedOut = await user.request(`${travel}/logout`, { method: 'POST' });
    console.log(
      `⑥ 差旅登出｜HTTP ${loggedOut.status}，撤销的刷新令牌=${lab.metrics.revocations}，差旅=${await status(`${travel}/me`)}，财务=${await status(`${finance}/me`)}`,
    );

    const again = await signIn(user, `${travel}/login`, lab.idp);
    await user.request(`${lab.idp}/idp/signout`, { method: 'POST' });
    console.log(
      `⑦ 身份方退出，没登记通知｜退出前再登差旅交互=${again.prompted}，退出后差旅=${await status(`${travel}/me`)}，财务=${await status(`${finance}/me`)}`,
    );

    const employee = createAgent(notified.origins);
    await signIn(employee, `${notified.apps}/travel/login`, notified.idp);
    await signIn(employee, `${notified.apps}/finance/login`, notified.idp);
    const out = await employee.request(`${notified.idp}/idp/signout`, { method: 'POST' });
    const replies = (await out.json()) as { notified: Record<string, number> };
    const after = await Promise.all(
      ['travel', 'finance'].map((id) => employee.request(`${notified.apps}/${id}/me`)),
    );
    console.log(
      `⑧ 身份方退出，登记了通知｜应用应答=${Object.values(replies.notified).join('、')}，差旅=${after[0]?.status}，财务=${after[1]?.status}`,
    );
  }
} finally {
  await Promise.all([lab.close(), notified.close()]);
}
