// node examples/oauth-flow.ts：一步步走一遍授权码加 PKCE，打印每一步谁发给谁、带了什么
import { startAuthServer } from '../dev/oauth-server.ts';
import { finishLogin, startLogin } from '../solution/src/oauth.ts';

const server = await startAuthServer({
  clients: [{ clientId: 'mll-chat', redirectUris: ['http://127.0.0.1:5463/oauth/callback'] }],
  users: [{ sub: 'sub-alice', name: 'Alice' }],
});
const config = {
  issuer: server.issuer,
  clientId: 'mll-chat',
  redirectUri: 'http://127.0.0.1:5463/oauth/callback',
};
const show = (url: URL) =>
  `${url.origin}${url.pathname}\n      ${[...url.searchParams].map(([k, v]) => `${k}=${v}`).join('\n      ')}`;

// region flow
console.log(
  '① 浏览器访问本站 /oauth/start，本站生成 state 和 code_verifier 留在服务端，把浏览器跳到授权服务器：',
);
const { url, pending } = startLogin(config, '/sessions/ses_1');
console.log(`   code_verifier（只在本站服务端）：${pending.codeVerifier}`);
console.log(`   跳转地址：${show(new URL(url))}`);

console.log('② 用户在授权服务器上点「同意」，授权服务器把浏览器跳回本站的回调地址：');
const approve = new URL('/authorize/approve', server.issuer);
approve.search = new URL(url).search;
approve.searchParams.set('sub', 'sub-alice');
const back = new URL((await fetch(approve, { redirect: 'manual' })).headers.get('location')!);
console.log(`   回调地址：${show(back)}`);

console.log(
  '③ 本站服务端核对 state，带上 code_verifier 去 /token 换访问令牌，再用它取 /userinfo：',
);
const query = Object.fromEntries(back.searchParams);
const result = await finishLogin(config, query, pending);
console.log(`   授权服务器说这是 ${result.subject}，登录后回到 ${result.returnTo}`);

console.log('④ 同一个授权码再换一次：');
try {
  await finishLogin(config, query, pending);
} catch (error) {
  console.log(`   ${(error as Error).message}（授权服务器只认第一次）`);
}
// endregion flow

await server.close();
