// 身份方换签名密钥：先公布再启用，和公布了马上启用，登录的结果不同
import { mock } from 'node:test';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import * as flow from '../solution/src/index.ts';
import { openLab } from '../solution/src/lab.ts';

const lab = await openLab(flow);
const { control, metrics, issuer, logoutToken } = lab.provider;
// jose 用 Date.now() 计算缓存有多旧，换成假时钟就不用真的等 30 秒
mock.timers.enable({ apis: ['Date'], now: lab.now() });

const provider = await flow.discover({ ...lab.clients.get('travel')!, jwksCooldown: 30_000 });

async function verify(keys: JWTVerifyGetKey) {
  // 借登出通知当样本：它和 ID Token 用同一套密钥签名
  const token = await logoutToken('travel', { sub: 'employee-demo-42' }); // secrets-scan: allow
  try {
    const { protectedHeader } = await jwtVerify(token, keys, {
      issuer,
      audience: 'travel',
      currentDate: new Date(lab.now()),
    });
    return `${protectedHeader.kid} 签的，通过`;
  } catch (error) {
    return `失败，${(error as { code: string }).code}`;
  }
}
const show = (label: string, result: string) =>
  console.log(`${label}：${result}（取过 ${metrics.keyFetches} 次公钥）`);

// #region rotate
show('平时', await verify(provider.keys));

const second = await control.publishNextKey();
control.signWith(second);
show('新公钥刚公布就启用', await verify(provider.keys));
mock.timers.tick(31_000);
show('31 秒之后再试', await verify(provider.keys));

const third = await control.publishNextKey();
mock.timers.tick(600_000);
show('公布了第三把，还用第二把签', await verify(provider.keys));
control.signWith(third);
show('10 分钟后才启用第三把', await verify(provider.keys));
// #endregion rotate

console.log('');
const fixed = createRemoteJWKSet(new URL(`${lab.idp}/idp/oauth2/keys`), {
  cacheMaxAge: Infinity,
  cooldownDuration: Infinity,
});
show('取一次就再也不更新的公钥', await verify(fixed));
control.signWith(await control.publishNextKey());
mock.timers.tick(86_400_000);
show('身份方换了第四把，过了一天', await verify(fixed));

mock.timers.reset();
await lab.close();
