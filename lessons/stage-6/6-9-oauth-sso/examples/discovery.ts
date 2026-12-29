// 看一眼身份方公布了什么：发现文档，和它指向的公钥集合
import * as flow from '../solution/src/index.ts';
import { openLab } from '../solution/src/lab.ts';

const lab = await openLab(flow);
const { issuer } = lab.provider;
// #region fetch-discovery
const discovery = await fetch(`${issuer}/.well-known/openid-configuration`);
const document = (await discovery.json()) as { jwks_uri: string };
const keys = (await (await fetch(document.jwks_uri)).json()) as {
  keys: { x: string; y: string }[];
};
// #endregion fetch-discovery

const show = (value: unknown) =>
  (Array.isArray(value) ? value.join(', ') : String(value)).replaceAll(lab.idp, 'http://idp');
console.log('发现文档');
for (const [name, value] of Object.entries(document)) console.log(`  ${name}: ${show(value)}`);
console.log('公钥集合');
for (const key of keys.keys) {
  // 公钥本来就是公开的，截短只是为了好看
  console.log(
    `  ${JSON.stringify({ ...key, x: `${key.x.slice(0, 6)}…`, y: `${key.y.slice(0, 6)}…` })}`,
  );
}
await lab.close();
