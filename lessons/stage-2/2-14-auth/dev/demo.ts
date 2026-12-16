// pnpm lesson demo 2.14：用你的代码跑六幕：密码哈希、用户名探测、会话固定、越权、JWT 攻击、第三方登录攻击。
// 每次运行起一个临时的 PostgreSQL 和课程自带的本地授权服务器，结束时清理。
import { generateKeyPairSync, randomBytes, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { startPostgres } from '@mll/lesson-kit/services';
import type * as AppModule from '../solution/src/app.ts';
import type * as JwtModule from '../solution/src/jwt.ts';
import type * as OAuthModule from '../solution/src/oauth.ts';
import type * as PasswordsModule from '../solution/src/passwords.ts';
import { startAuthServer } from './oauth-server.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const load = async <T>(name: string) => (await import(join(target, 'src', name))) as T;
const passwords = await load<typeof PasswordsModule>('passwords.ts');
const { signJwt, verifyJwt } = await load<typeof JwtModule>('jwt.ts');
const { createOAuthClient } = await load<typeof OAuthModule>('oauth.ts');
const { buildApp } = await load<typeof AppModule>('app.ts');

const LOW = { memoryKiB: 64, passes: 1, parallelism: 1 };
const REDIRECT_URI = 'http://127.0.0.1:5463/oauth/callback';
const PASSWORD = 'correct horse battery staple';
const sidOf = (setCookie: unknown) =>
  /(?:^|,\s*)sid=([^;]*)/.exec(String(setCookie))?.[1] || undefined;

console.log('正在启动临时的 PostgreSQL 和本地授权服务器……');
const pg = await startPostgres();
const pool = new Pool({ connectionString: pg.url });
pool.on('error', () => {});
await pool.query(await readFile(join(target, 'schema.sql'), 'utf8'));
const authServer = await startAuthServer({
  clients: [{ clientId: 'mll-chat', redirectUris: [REDIRECT_URI] }],
  users: [
    { sub: 'sub-alice', name: 'Alice' },
    { sub: 'sub-mallory', name: 'Mallory' },
  ],
});
for (const name of ['alice', 'bob', 'mallory']) {
  await pool.query('INSERT INTO users VALUES ($1, $2, $3, $4)', [
    `usr_${name}`,
    name,
    await passwords.hashPassword(PASSWORD, LOW),
    `sub-${name}`,
  ]);
}
await pool.query("INSERT INTO sessions VALUES ('ses_bob', 'usr_bob', 'Bob 的会话', now(), now())");
const accessSecret = randomBytes(32);
const app = buildApp({
  pool,
  oauth: createOAuthClient({
    issuer: authServer.issuer,
    clientId: 'mll-chat',
    redirectUri: REDIRECT_URI,
  }),
  accessTokens: { secret: accessSecret, audience: 'mll-chat-api' },
  passwordParams: LOW,
});
const login = async (username: string, sid?: string) => {
  const r = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username, password: PASSWORD },
    headers: sid === undefined ? {} : { cookie: `sid=${sid}` },
  });
  return { setCookie: String(r.headers['set-cookie']), sid: sidOf(r.headers['set-cookie']) };
};
const me = async (sid: string | undefined) => {
  const r = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `sid=${sid}` } });
  return r.statusCode === 200 ? r.json<{ userId: string }>().userId : `HTTP ${r.statusCode}`;
};

console.log('① 同一个密码哈希两次（默认参数）');
let started = performance.now();
const h1 = await passwords.hashPassword(PASSWORD);
const ms = performance.now() - started;
const h2 = await passwords.hashPassword(PASSWORD);
console.log(`   ${h1}\n   ${h2}`);
console.log(`   两次${h1 === h2 ? '相同' : '不同'}，算一次用了 ${ms.toFixed(1)} 毫秒`);
console.log('   正确的实现：两次不同（每次随机加盐），算一次要好几毫秒');

console.log('② 登录接口：用户不存在和密码错误各试 5 次，耗时的中位数（默认参数）');
const users = new Map([['alice', { id: 'usr_alice', passwordHash: h1 }]]);
const find = (u: string) => Promise.resolve(users.get(u) ?? null);
const median = async (username: string) => {
  const times: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    started = performance.now();
    await passwords.authenticate(find, username, 'wrong password');
    if (i > 0) times.push(performance.now() - started);
  }
  return times.sort((a, b) => a - b)[2]!;
};
const missing = await median('nobody');
const wrong = await median('alice');
console.log(`   用户不存在 ${missing.toFixed(1)} 毫秒，密码错误 ${wrong.toFixed(1)} 毫秒`);
console.log('   正确的实现：两者接近');

console.log('③ 会话固定：Mallory 把自己的有效编号塞进 Alice 的浏览器，Alice 带着它登录');
const mallory = await login('mallory');
const alice = await login('alice', mallory.sid);
console.log(
  `   Alice 登录后的编号${alice.sid === mallory.sid ? '和 Mallory 给的一样' : '是新发的'}；Mallory 用自己那个编号访问 /api/me → ${await me(mallory.sid)}`,
);
console.log(`   Set-Cookie：${alice.setCookie}`);
await app.inject({ method: 'POST', url: '/logout', headers: { cookie: `sid=${alice.sid}` } });
console.log(`   Alice 退出后，旧编号访问 /api/me → ${await me(alice.sid)}`);
console.log(
  '   正确的实现：新编号；Mallory 看到 HTTP 401；Cookie 带 HttpOnly、Secure、SameSite；退出后 HTTP 401',
);

console.log('④ 越权：Alice 登录后请求 Bob 的会话 /api/sessions/ses_bob');
const again = await login('alice');
const others = await app.inject({
  method: 'GET',
  url: '/api/sessions/ses_bob',
  headers: { cookie: `sid=${again.sid}` },
});
console.log(`   HTTP ${others.statusCode} ${others.body}`);
console.log('   正确的实现：HTTP 404');

console.log('⑤ JWT：服务端只收 RS256，公钥以 PEM 文本配置；下面四个令牌各是什么结果');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const now = Math.floor(Date.now() / 1000);
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const claims = { sub: 'usr_alice', aud: 'mll-chat-api', exp: now + 300 };
const forged = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...claims, sub: 'usr_admin' })}`;
const tokens: [string, string][] = [
  ['正常的 RS256 令牌', signJwt(claims, { alg: 'RS256', privateKey })],
  ['alg: none 的令牌', `${b64({ alg: 'none' })}.${b64({ ...claims, sub: 'usr_admin' })}.`],
  [
    '用公钥文本当 HS256 密钥伪造的令牌',
    `${forged}.${createHmac('sha256', publicPem).update(forged).digest('base64url')}`,
  ],
  [
    '发给别的服务（aud 不符）的令牌',
    signJwt({ ...claims, aud: 'other-api' }, { alg: 'RS256', privateKey }),
  ],
];
for (const [label, token] of tokens) {
  try {
    const verified = verifyJwt(token, publicPem, {
      algorithms: ['RS256'],
      audience: 'mll-chat-api',
    });
    console.log(`   ${label}：接受，sub=${verified.sub}`);
  } catch (error) {
    console.log(`   ${label}：拒绝（${error instanceof Error ? error.message : String(error)}）`);
  }
}
console.log('   正确的实现：只接受第一个');

console.log('⑥ 第三方登录');
const start = async (returnTo = '/') => {
  const r = await app.inject({
    method: 'GET',
    url: `/oauth/start?returnTo=${encodeURIComponent(returnTo)}`,
  });
  const flow = /oauth_flow=([^;]*)/.exec(String(r.headers['set-cookie']))?.[1];
  return { flow, authorize: new URL(String(r.headers.location)) };
};
const approve = async (authorize: URL, sub: string) => {
  const url = new URL('/authorize/approve', authServer.issuer);
  url.search = authorize.search;
  url.searchParams.set('sub', sub);
  return new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!);
};
const callback = async (back: URL, flow: string | undefined) => {
  const r = await app.inject({
    method: 'GET',
    url: `/oauth/callback${back.search}`,
    headers: { cookie: `oauth_flow=${flow}` },
  });
  const sid = sidOf(r.headers['set-cookie']);
  return {
    result: sid ? `登录成了 ${await me(sid)}` : `没有登录（HTTP ${r.statusCode}）`,
    location: r.headers.location,
  };
};
const malloryLink = await approve((await start()).authorize, 'sub-mallory');
const aliceFlow = await start();
console.log(
  `   Alice 的浏览器打开了 Mallory 做好的回调链接：${(await callback(malloryLink, aliceFlow.flow)).result}`,
);
const victim = await start();
const stolen = await approve(victim.authorize, 'sub-alice');
const attacker = await start();
stolen.searchParams.set('state', attacker.authorize.searchParams.get('state') ?? '');
console.log(
  `   Mallory 用偷来的 Alice 的授权码：${(await callback(stolen, attacker.flow)).result}`,
);
const evil = await start('//evil.example/login');
const landed = await callback(await approve(evil.authorize, 'sub-alice'), evil.flow);
console.log(`   returnTo=//evil.example/login，登录后跳到：${String(landed.location)}`);
console.log('   正确的实现：前两个都没有登录，最后跳回 /');

await app.close();
await authServer.close();
await pool.end();
await pg.stop();
