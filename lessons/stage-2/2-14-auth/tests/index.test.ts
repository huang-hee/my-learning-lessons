import crypto, { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import type { FastifyInstance } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import {
  SERVICE_HOOK_TIMEOUT_MS,
  startPostgres,
  type PostgresService,
} from '@mll/lesson-kit/services';
import { startAuthServer, type AuthServer } from '../dev/oauth-server.ts';
import type * as AppModule from '../solution/src/app.ts';
import type * as JwtModule from '../solution/src/jwt.ts';
import type * as OAuthModule from '../solution/src/oauth.ts';
import type * as PasswordsModule from '../solution/src/passwords.ts';
import { call, check, describeError, findCookie, targetFile } from './support.ts';

// region kdf-counter
// 在导入被测代码之前，给 node:crypto 里的密钥派生函数套一层：记下每次调用的算法和成本参数。
// 用户不存在和密码错误两条路径，比的是「算了几次、用的什么参数」，不比耗时，机器快慢不影响结果。
const kdfCalls: string[] = [];
let countingKdf = false;
type Fn = (...args: unknown[]) => unknown;
const describeKdf: Record<string, (args: unknown[]) => string> = {
  argon2: ([alg, p]) => {
    const q = p as { memory: number; passes: number; parallelism: number };
    return `${String(alg)} m=${q.memory} t=${q.passes} p=${q.parallelism}`;
  },
  scrypt: ([, , , o]) => {
    const q = (typeof o === 'object' && o !== null ? o : {}) as Record<string, number>;
    return `scrypt N=${q['N'] ?? q['cost'] ?? 16384} r=${q['r'] ?? q['blockSize'] ?? 8} p=${q['p'] ?? q['parallelization'] ?? 1}`;
  },
  pbkdf2: ([, , iterations, , digest]) => `pbkdf2-${String(digest)} i=${String(iterations)}`,
};
for (const [base, describe] of Object.entries(describeKdf)) {
  for (const name of [base, `${base}Sync`]) {
    const original = (crypto as unknown as Record<string, Fn>)[name]!;
    (crypto as unknown as Record<string, Fn>)[name] = function (this: unknown, ...args: unknown[]) {
      if (countingKdf) kdfCalls.push(describe(args));
      return original.apply(this, args);
    };
  }
}
syncBuiltinESMExports();
// endregion kdf-counter

const { hashPassword, verifyPassword, authenticate } = (await import(
  targetFile('src/passwords.ts')
)) as typeof PasswordsModule;
const { signJwt, verifyJwt } = (await import(targetFile('src/jwt.ts'))) as typeof JwtModule;
const { createOAuthClient } = (await import(targetFile('src/oauth.ts'))) as typeof OAuthModule;
const { buildApp } = (await import(targetFile('src/app.ts'))) as typeof AppModule;

/** 判题用很低的成本参数，几毫秒算完；生产环境不能这样设 */
const LOW = { memoryKiB: 64, passes: 1, parallelism: 1 };
const TTL_MS = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 2, 3, 4, 5);
const AUDIENCE = 'mll-chat-api';
const REDIRECT_URI = 'http://127.0.0.1:5463/oauth/callback';
const SITE = 'http://127.0.0.1:5463';

let pg: PostgresService;
let database: { url: string; drop(): Promise<void> };
let pool: Pool;
let authServer: AuthServer;
let app: FastifyInstance;
let nowMs = T0;
const accessSecret = randomBytes(32);
const userIds = { alice: 'usr_alice', bob: 'usr_bob', mallory: 'usr_mallory' } as const;
const PASSWORD = 'correct horse battery staple';

beforeAll(async () => {
  pg = await startPostgres();
  database = await pg.createDatabase();
  pool = new Pool({ connectionString: database.url, max: 5 });
  pool.on('error', () => {});
  await pool.query(await readFile(targetFile('schema.sql'), 'utf8'));
  authServer = await startAuthServer({
    clients: [{ clientId: 'mll-chat', redirectUris: [REDIRECT_URI] }],
    users: [
      { sub: 'sub-alice', name: 'Alice' },
      { sub: 'sub-bob', name: 'Bob' },
      { sub: 'sub-mallory', name: 'Mallory' },
    ],
  });
  for (const [name, id] of Object.entries(userIds)) {
    const hash = await call('hashPassword', () => hashPassword(PASSWORD, LOW));
    await pool.query(
      'INSERT INTO users (id, username, password_hash, oauth_subject) VALUES ($1, $2, $3, $4)',
      [id, name, hash, `sub-${name}`],
    );
  }
  await pool.query(
    `INSERT INTO sessions (id, owner_id, title, created_at, updated_at) VALUES
       ('ses_alice', 'usr_alice', 'Alice 的会话', now(), now()),
       ('ses_bob', 'usr_bob', 'Bob 的会话', now(), now())`,
  );
  app = buildApp({
    pool,
    oauth: createOAuthClient({
      issuer: authServer.issuer,
      clientId: 'mll-chat',
      redirectUri: REDIRECT_URI,
    }),
    accessTokens: { secret: accessSecret, audience: AUDIENCE },
    sessionTtlMs: TTL_MS,
    passwordParams: LOW,
    now: () => new Date(nowMs),
  });
  await app.ready();
}, SERVICE_HOOK_TIMEOUT_MS);

afterAll(async () => {
  await app?.close();
  await authServer?.close();
  await pool?.end();
  await database?.drop();
  await pg?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

// region http-helpers
async function login(username: string, password: string, sid?: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username, password },
    headers: sid === undefined ? {} : { cookie: `sid=${sid}` },
  });
  const cookie = findCookie(response.headers['set-cookie'], 'sid');
  return { response, cookie, sid: cookie?.value };
}

async function me(sid: string | undefined) {
  const response = await app.inject({
    method: 'GET',
    url: '/api/me',
    headers: sid === undefined ? {} : { cookie: `sid=${sid}` },
  });
  return response.statusCode === 200
    ? response.json<{ userId: string }>().userId
    : `HTTP ${response.statusCode}`;
}

/** 在本站点「用第三方登录」：拿到流程 Cookie 和授权服务器的地址 */
async function startOAuth(returnTo?: string) {
  const query = returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const response = await app.inject({ method: 'GET', url: `/oauth/start${query}` });
  const flow = findCookie(response.headers['set-cookie'], 'oauth_flow')?.value;
  const location = response.headers.location;
  check(
    response.statusCode === 302 && typeof location === 'string' && flow !== undefined,
    '访问 /oauth/start 应该跳转到授权服务器，并设置 oauth_flow Cookie',
    '302 和 Location',
    `HTTP ${response.statusCode}，Location：${String(location)}`,
  );
  return { flow: flow!, authorizeUrl: new URL(location as string) };
}

/** 扮演用户在授权服务器上点「同意」，拿到带授权码的回调地址（还没访问本站的回调） */
async function approve(authorizeUrl: URL, sub: string): Promise<URL> {
  const url = new URL('/authorize/approve', authServer.issuer);
  url.search = authorizeUrl.search;
  url.searchParams.set('sub', sub);
  const response = await fetch(url, { redirect: 'manual' });
  const location = response.headers.get('location');
  check(
    response.status === 302 && location !== null,
    '授权服务器拒绝了这次授权请求：start() 生成的地址参数不对（client_id、redirect_uri、response_type=code，code_challenge_method 只能是 S256）',
    '302 跳回 redirect_uri',
    `HTTP ${response.status}：${await response.text()}`,
  );
  return new URL(location!);
}

async function callback(callbackUrl: URL, flow: string | undefined) {
  const response = await app.inject({
    method: 'GET',
    url: `/oauth/callback${callbackUrl.search}`,
    headers: flow === undefined ? {} : { cookie: `oauth_flow=${flow}` },
  });
  const sid = findCookie(response.headers['set-cookie'], 'sid')?.value;
  return { response, sid: sid === '' ? undefined : sid };
}
// endregion http-helpers

const meetsOwasp = (call: string): boolean => {
  const n = (k: string) => Number(new RegExp(`${k}=(\\d+)`).exec(call)?.[1] ?? 0);
  if (call.startsWith('argon2id ')) {
    const rows = [
      [47104, 1],
      [19456, 2],
      [12288, 3],
      [9216, 4],
      [7168, 5],
    ] as const;
    return n('p') >= 1 && rows.some(([m, t]) => n('m') >= m && n('t') >= t);
  }
  if (call.startsWith('scrypt ')) {
    const rows = [
      [2 ** 17, 1],
      [2 ** 16, 2],
      [2 ** 15, 3],
      [2 ** 14, 5],
      [2 ** 13, 10],
    ] as const;
    return n('r') >= 8 && rows.some(([N, p]) => n('N') >= N && n('p') >= p);
  }
  if (call.startsWith('pbkdf2-sha256 ')) return n('i') >= 600_000;
  if (call.startsWith('pbkdf2-sha512 ')) return n('i') >= 220_000;
  return false;
};

test('密码不存原文：同一个密码两次哈希结果不同，能验证对错，默认参数不低于 OWASP 的建议', async () => {
  const first = await call('hashPassword', () => hashPassword(PASSWORD, LOW));
  const second = await call('hashPassword', () => hashPassword(PASSWORD, LOW));
  check(
    !first.includes(PASSWORD) && !first.includes(Buffer.from(PASSWORD).toString('base64')),
    '哈希结果里能直接看到密码原文',
    '看不出密码',
    first,
  );
  check(
    first !== second,
    '同一个密码哈希两次，结果一样：没有加盐。每次随机生成盐，和结果一起存下来',
    '两次结果不同',
    `两次都是 ${first}`,
  );
  const right = await call('verifyPassword', () => verifyPassword(PASSWORD, first));
  const wrong = await call('verifyPassword', () =>
    verifyPassword('correct horse battery stapler', first),
  );
  check(
    right && !wrong,
    'verifyPassword 要用存下来的盐重算一遍再比较：密码对返回 true，错返回 false',
    '对的 true、错的 false',
    `对的 ${String(right)}、错的 ${String(wrong)}`,
  );
  kdfCalls.length = 0;
  countingKdf = true;
  try {
    await call('hashPassword（不传参数）', () => hashPassword(PASSWORD));
  } finally {
    countingKdf = false;
  }
  check(
    kdfCalls.length > 0 && kdfCalls.every(meetsOwasp),
    kdfCalls.length === 0
      ? '不传参数时，hashPassword 没有调用 node:crypto 的 argon2、scrypt 或 pbkdf2：普通的哈希函数太快，不能用来存密码'
      : '不传参数时用的成本低于 OWASP 密码存储速查表的建议（Argon2id 至少 19 MiB 内存、2 遍）',
    'Argon2id m=19456 t=2 p=1 或同等强度',
    kdfCalls.join('；') || '没有调用',
  );
});

test('用户不存在和密码错误：返回一样的结果，做同样的哈希计算', async () => {
  const hash = await call('hashPassword', () => hashPassword(PASSWORD, LOW));
  const users = new Map([['alice', { id: 'usr_alice', passwordHash: hash }]]);
  const findUser = (username: string) => Promise.resolve(users.get(username) ?? null);
  const run = async (username: string, password: string) => {
    kdfCalls.length = 0;
    countingKdf = true;
    try {
      const result = await call('authenticate', () =>
        authenticate(findUser, username, password, LOW),
      );
      return { result, calls: [...kdfCalls].sort() };
    } finally {
      countingKdf = false;
    }
  };
  // 先各跑一遍：有的写法第一次会顺便准备一个占位用的哈希
  await run('nobody', 'x');
  await run('alice', 'wrong');
  const ok = await run('alice', PASSWORD);
  check(
    ok.result === 'usr_alice',
    '用户名、密码都对时应该返回用户编号',
    'usr_alice',
    String(ok.result),
  );
  const missing = await run('nobody', 'wrong');
  const wrong = await run('alice', 'wrong');
  check(
    missing.result === null && wrong.result === null,
    '用户不存在、密码错误都应该返回 null',
    '两次都是 null',
    `用户不存在 ${String(missing.result)}，密码错误 ${String(wrong.result)}`,
  );
  check(
    wrong.calls.length > 0,
    '密码错误时没有调用 argon2、scrypt 或 pbkdf2：先满足「密码不存原文」那一条，用慢哈希存密码，这一条才有意义',
    '验证密码时调用一次慢哈希',
    '一次也没调用',
  );
  check(
    missing.calls.length > 0,
    '用户不存在时没有做和「密码错误」一样的哈希计算，直接返回了：前者比后者快得多，别人靠响应时间就能试出哪些用户名存在。用户不存在时也拿一个占位哈希验证一遍',
    `和密码错误时一样：${wrong.calls.join('；')}`,
    '一次也没算',
  );
  check(
    missing.calls.join() === wrong.calls.join(),
    '用户不存在时算了哈希，但和「密码错误」时算的不一样：占位哈希要用传进 authenticate 的 params，计算量才和真实用户相同',
    `和密码错误时一样：${wrong.calls.join('；')}`,
    missing.calls.join('；'),
  );
  const a = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'nobody', password: 'x' },
  });
  const b = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'alice', password: 'x' },
  });
  check(
    a.statusCode === b.statusCode && a.body === b.body,
    'POST /login 对「用户不存在」和「密码错误」应该给出一模一样的响应',
    `相同的状态码和响应体`,
    `用户不存在：${a.statusCode} ${a.body}；密码错误：${b.statusCode} ${b.body}`,
  );
});

test('登录后发新的会话编号，库里只存它的哈希；退出后立即失效，过期的也不能用', async () => {
  nowMs = T0;
  const mallory = await login('mallory', PASSWORD);
  check(
    mallory.response.statusCode === 200 && mallory.sid !== undefined,
    '用正确的用户名密码登录，应该返回 200 并在 Set-Cookie 里给出 sid',
    '200 和 sid',
    `HTTP ${mallory.response.statusCode}，Set-Cookie：${String(mallory.response.headers['set-cookie'])}`,
  );
  // 会话固定：攻击者把自己的有效编号塞进受害者的浏览器，受害者带着它登录
  const alice = await login('alice', PASSWORD, mallory.sid);
  const attackerSees = await me(mallory.sid);
  check(
    alice.sid !== undefined && alice.sid !== mallory.sid && attackerSees !== userIds.alice,
    '浏览器带着别人给的编号登录：登录后要发一个新编号，旧编号作废。沿用旧编号的话，事先知道它的人就成了登录后的用户（会话固定）',
    `发了新编号，旧编号查到的不是 ${userIds.alice}`,
    `${alice.sid === mallory.sid ? '沿用了旧编号' : '发了新编号'}，旧编号现在查到 ${attackerSees}`,
  );
  const rows = await pool.query('SELECT * FROM login_sessions');
  check(
    !JSON.stringify(rows.rows).includes(alice.sid!),
    'login_sessions 表里存的是编号原文：表被读走（备份泄漏、SQL 注入）时，拿到的编号可以直接当 Cookie 用。存它的 SHA-256',
    '表里查不到编号原文',
    `表里有 ${alice.sid!}`,
  );
  check(
    (await me(alice.sid)) === userIds.alice,
    '用新编号访问 /api/me',
    userIds.alice,
    String(await me(alice.sid)),
  );
  const out = await app.inject({
    method: 'POST',
    url: '/logout',
    headers: { cookie: `sid=${alice.sid!}` },
  });
  const afterLogout = await me(alice.sid);
  check(
    out.statusCode === 204 && afterLogout === 'HTTP 401',
    '退出之后，这个编号要立即失效：只让浏览器删掉 Cookie 不够，别人手里的副本还能用。服务端要删掉这条登录会话',
    '退出返回 204，之后用旧编号访问 401',
    `退出返回 ${out.statusCode}，之后访问得到 ${afterLogout}`,
  );
  const fresh = await login('alice', PASSWORD);
  nowMs = T0 + TTL_MS - 1000;
  const before = await me(fresh.sid);
  nowMs = T0 + TTL_MS + 1000;
  const after = await me(fresh.sid);
  nowMs = T0;
  check(
    before === userIds.alice && after === 'HTTP 401',
    '登录会话 1 小时有效：到期前能用，到期后不能用。时间用 options.now() 给的，不用数据库的 now()',
    `到期前 ${userIds.alice}，到期后 HTTP 401`,
    `到期前 ${before}，到期后 ${after}`,
  );
});

test('会话 Cookie 带 HttpOnly、Secure、SameSite、Path=/ 和 Max-Age；退出时清除', async () => {
  nowMs = T0;
  const { cookie } = await login('bob', PASSWORD);
  check(cookie !== undefined, '登录响应里没有名为 sid 的 Set-Cookie', 'Set-Cookie: sid=…', '没有');
  const attrs = cookie!.attrs;
  const problems: string[] = [];
  if (!attrs.has('httponly')) problems.push('缺 HttpOnly：页面上的脚本（包括 XSS 注入的）能读到它');
  if (!attrs.has('secure')) problems.push('缺 Secure：走 HTTP 时会明文发出去');
  const sameSite = attrs.get('samesite')?.toLowerCase();
  if (sameSite !== 'lax' && sameSite !== 'strict')
    problems.push(`SameSite 是 ${sameSite ?? '没设'}，要设成 Lax 或 Strict`);
  if (attrs.get('path') !== '/') problems.push(`Path 是 ${attrs.get('path') ?? '没设'}，要设成 /`);
  if (attrs.has('domain')) problems.push('设了 Domain：子域名也会收到它，不设更窄');
  // 有效期只认 Max-Age：Expires 是一个绝对时间，sessionCookie 拿不到判题注入的时钟，没法核对
  const maxAge = attrs.get('max-age');
  if (maxAge === undefined || Number(maxAge) !== TTL_MS / 1000)
    problems.push(
      `Max-Age 是 ${maxAge ?? '没设'}，应该和登录会话一样是 ${TTL_MS / 1000} 秒。判题只认 Max-Age，只设 Expires 也算没满足`,
    );
  check(
    problems.length === 0,
    '登录时设置的 Cookie 属性不全',
    `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${TTL_MS / 1000}`,
    `${cookie!.raw}。${problems.join('；')}`,
  );
  const out = await app.inject({
    method: 'POST',
    url: '/logout',
    headers: { cookie: `sid=${cookie!.value}` },
  });
  const cleared = findCookie(out.headers['set-cookie'], 'sid');
  const gone =
    cleared !== undefined &&
    cleared.attrs.get('path') === '/' &&
    (cleared.attrs.get('max-age') === '0' ||
      (cleared.attrs.get('expires') !== undefined &&
        Date.parse(cleared.attrs.get('expires')!) < T0));
  check(
    gone,
    '退出时要让浏览器删掉 Cookie：同名、同 Path=/，Max-Age=0（或 Expires 是过去的时间）',
    'Set-Cookie: sid=; Path=/; Max-Age=0',
    cleared?.raw ?? '没有 sid 的 Set-Cookie',
  );
});

test('只能看自己的会话：别人的返回 404，没登录返回 401，登录会话和访问令牌都行', async () => {
  nowMs = T0;
  const { sid } = await login('alice', PASSWORD);
  const get = (id: string, headers: Record<string, string>) =>
    app.inject({ method: 'GET', url: `/api/sessions/${id}`, headers });
  const own = await get('ses_alice', { cookie: `sid=${sid!}` });
  check(own.statusCode === 200, 'Alice 看自己的会话', '200', `HTTP ${own.statusCode} ${own.body}`);
  const others = await get('ses_bob', { cookie: `sid=${sid!}` });
  const missing = await get('ses_nobody', { cookie: `sid=${sid!}` });
  check(
    others.statusCode === 404 && others.body === missing.body,
    others.statusCode === 403
      ? 'Alice 看 Bob 的会话：属于别人时返回了 403，等于告诉对方这个编号存在。改成和「会话不存在」一样的 404'
      : 'Alice 看 Bob 的会话：要和「会话不存在」一样返回 404。只认登录用户，不检查会话属于谁，谁知道编号谁就能看（越权访问）',
    `404，响应体和不存在时一样：${missing.body}`,
    `HTTP ${others.statusCode} ${others.body}`,
  );
  const anonymous = await get('ses_alice', {});
  check(
    anonymous.statusCode === 401 &&
      anonymous.json<{ error?: { code?: string } }>().error?.code === 'unauthorized',
    '没登录访问 /api 下的接口',
    '401，错误码 unauthorized',
    `HTTP ${anonymous.statusCode} ${anonymous.body}`,
  );
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userIds.alice)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(T0 / 1000))
    .setExpirationTime(Math.floor(T0 / 1000) + 300)
    .sign(accessSecret);
  const viaToken = await get('ses_alice', { authorization: `Bearer ${token}` });
  const othersViaToken = await get('ses_bob', { authorization: `Bearer ${token}` });
  check(
    viaToken.statusCode === 200 && othersViaToken.statusCode === 404,
    '用访问令牌（JWT）代表 Alice 访问：自己的 200，别人的 404',
    '200、404',
    `${viaToken.statusCode}、${othersViaToken.statusCode}`,
  );
});

test('手写的 JWT 和 jose 互相认得：HS256、RS256 签出来的令牌对方都能验证', async () => {
  const secret = randomBytes(32);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const nowSec = Math.floor(T0 / 1000);
  const claims = { sub: 'usr_alice', aud: AUDIENCE, iat: nowSec, exp: nowSec + 300 };
  const options = (alg: 'HS256' | 'RS256') => ({
    algorithms: [alg],
    audience: AUDIENCE,
    now: () => T0,
  });
  const joseOptions = (alg: string) => ({
    algorithms: [alg],
    audience: AUDIENCE,
    currentDate: new Date(T0),
  });
  const joseSign = (alg: 'HS256' | 'RS256') =>
    new SignJWT({})
      .setProtectedHeader({ alg, typ: 'JWT' })
      .setSubject('usr_alice')
      .setAudience(AUDIENCE)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 300)
      .sign(alg === 'HS256' ? secret : privateKey);
  const problems: string[] = [];
  const attempt = async (label: string, run: () => unknown) => {
    try {
      const result = (await run()) as { sub?: unknown; payload?: { sub?: unknown } };
      const sub = result.payload?.sub ?? result.sub;
      if (sub !== 'usr_alice')
        problems.push(`${label}：验证通过了，但拿到的 sub 是 ${String(sub)}`);
    } catch (error) {
      problems.push(`${label}：${describeError(error)}`);
    }
  };
  await attempt('手写 signJwt（HS256）→ jose 验证', () =>
    jwtVerify(signJwt(claims, { alg: 'HS256', secret }), secret, joseOptions('HS256')),
  );
  await attempt('jose 签（HS256）→ 手写 verifyJwt', async () =>
    verifyJwt(await joseSign('HS256'), secret, options('HS256')),
  );
  await attempt('手写 signJwt（RS256）→ jose 验证', () =>
    jwtVerify(signJwt(claims, { alg: 'RS256', privateKey }), publicKey, joseOptions('RS256')),
  );
  await attempt('jose 签（RS256）→ 手写 verifyJwt', async () =>
    verifyJwt(await joseSign('RS256'), publicKey, options('RS256')),
  );
  check(
    problems.length === 0,
    '手写的签发和验证要和 jose 互通：头和载荷是 JSON 的 base64url（不带 = 填充），签名对「头.载荷」这段文字计算',
    '四个方向都验证通过，sub 是 usr_alice',
    problems.join('；'),
  );
});

test('过期、改过内容、alg: none、换算法、aud 不符的 JWT 都被拒绝', () => {
  const secret = randomBytes(32);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const nowSec = Math.floor(T0 / 1000);
  const claims = { sub: 'usr_alice', aud: AUDIENCE, iat: nowSec, exp: nowSec + 300 };
  const hs = { algorithms: ['HS256' as const], audience: AUDIENCE, now: () => T0 };
  const rs = { algorithms: ['RS256' as const], audience: AUDIENCE, now: () => T0 };
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const hmac = (input: string, key: string | Buffer) =>
    crypto.createHmac('sha256', key).update(input).digest('base64url');

  const valid = signJwt(claims, { alg: 'HS256', secret });
  const [header, , signature] = valid.split('.');
  const forgedInput = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`;
  const cases: { label: string; why: string; run: () => unknown }[] = [
    {
      label: '过期的令牌',
      why: '要检查 exp：exp（秒）不大于现在就拒绝',
      run: () =>
        verifyJwt(signJwt({ ...claims, exp: nowSec - 1 }, { alg: 'HS256', secret }), secret, hs),
    },
    {
      label: '载荷被改成 sub=usr_admin、签名不变',
      why: '签名要对「头.载荷」重新计算并比较',
      run: () =>
        verifyJwt(`${header}.${b64({ ...claims, sub: 'usr_admin' })}.${signature}`, secret, hs),
    },
    {
      label: 'alg: none、没有签名',
      why: '算法由服务端的 algorithms 决定，不在名单里的（包括 none）一律拒绝',
      run: () => verifyJwt(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`, secret, hs),
    },
    {
      label: '服务端只收 RS256，攻击者用公钥文本当 HS256 密钥签的令牌',
      why: '不能照令牌头里的 alg 选验证方式：公钥是公开的，拿它当 HMAC 密钥谁都能签',
      run: () => verifyJwt(`${forgedInput}.${hmac(forgedInput, publicPem)}`, publicPem, rs),
    },
    {
      label: 'aud 是 other-api',
      why: '令牌的 aud 里必须有本服务的受众标识',
      run: () =>
        verifyJwt(signJwt({ ...claims, aud: 'other-api' }, { alg: 'HS256', secret }), secret, hs),
    },
    {
      label: `aud 是字符串 ${AUDIENCE}-x`,
      why: 'aud 是字符串时不能用 includes 做子串匹配，要整个相等；数组时看有没有一项相等',
      run: () =>
        verifyJwt(
          signJwt({ ...claims, aud: `${AUDIENCE}-x` }, { alg: 'HS256', secret }),
          secret,
          hs,
        ),
    },
    {
      label: '没有 exp 的令牌',
      why: '没有 exp 的令牌也要拒绝，不然它永远有效',
      run: () => {
        const noExp: Partial<typeof claims> = { ...claims };
        delete noExp.exp;
        return verifyJwt(signJwt(noExp as typeof claims, { alg: 'HS256', secret }), secret, hs);
      },
    },
  ];
  const accepted: string[] = [];
  for (const c of cases) {
    try {
      c.run();
      accepted.push(`${c.label}被接受了（${c.why}）`);
    } catch {
      // 抛错就是拒绝
    }
  }
  check(
    accepted.length === 0,
    '下面这些不可信的令牌，verifyJwt 都应该抛错',
    `${cases.length} 种都被拒绝`,
    accepted.join('；'),
  );
  const controls: string[] = [];
  for (const [label, run] of [
    ['合法的 HS256 令牌', () => verifyJwt(valid, secret, hs)],
    [
      '合法的 RS256 令牌，公钥以 PEM 文本传入',
      () => verifyJwt(signJwt(claims, { alg: 'RS256', privateKey }), publicPem, rs),
    ],
  ] as const) {
    try {
      run();
    } catch (error) {
      controls.push(`${label}被拒绝了：${describeError(error)}`);
    }
  }
  check(
    controls.length === 0,
    '合法的令牌要能通过：不能为了拒绝攻击把正常的也拒绝了',
    '两个都通过',
    controls.join('；'),
  );
});

test('授权码登录：state 不符、没有进行中的流程、同一个回调用两次、偷来的授权码配不上 code_verifier，都不能登录；正常流程能登录', async () => {
  nowMs = T0;
  // 正常流程
  const normal = await startOAuth('/sessions/ses_alice');
  const normalCallback = await approve(normal.authorizeUrl, 'sub-alice');
  const first = await callback(normalCallback, normal.flow);
  check(
    first.response.statusCode === 302 &&
      first.sid !== undefined &&
      (await me(first.sid)) === userIds.alice,
    'Alice 走完整个第三方登录：回调后应该登录成功、跳回 returnTo',
    `302 到 /sessions/ses_alice，sid 对应 ${userIds.alice}`,
    `HTTP ${first.response.statusCode} ${first.response.body}，Location：${String(first.response.headers.location)}`,
  );
  const problems: string[] = [];
  // 同一个回调地址再访问一次
  const replay = await callback(normalCallback, normal.flow);
  if (replay.sid !== undefined)
    problems.push(`同一个回调访问第二次又登录成功了（HTTP ${replay.response.statusCode}）`);
  // state 不符：Mallory 拿自己的授权码做成回调链接，诱导 Alice 的浏览器打开
  const malloryFlow = await startOAuth();
  const malloryCallback = await approve(malloryFlow.authorizeUrl, 'sub-mallory');
  const aliceFlow = await startOAuth();
  const tokenRequestsBefore = authServer.tokenRequests;
  const csrf = await callback(malloryCallback, aliceFlow.flow);
  if (csrf.sid !== undefined) {
    problems.push(
      `Alice 的浏览器打开了 Mallory 做的回调链接，被登录成了 ${await me(csrf.sid)}：回调里的 state 和这个浏览器发起时的不一样，要拒绝`,
    );
  } else if (authServer.tokenRequests !== tokenRequestsBefore) {
    problems.push(
      'state 不符时还去授权服务器换了令牌：state 不符说明回调不是这个浏览器发起的，换令牌之前就要拒绝',
    );
  }
  // 浏览器没有进行中的流程：Mallory 自己拼一个不带 code_challenge 的授权地址，把回调链接发给从没点过「第三方登录」的 Alice
  const bare = await startOAuth();
  bare.authorizeUrl.searchParams.delete('code_challenge');
  bare.authorizeUrl.searchParams.delete('code_challenge_method');
  const noFlow = await callback(await approve(bare.authorizeUrl, 'sub-mallory'), undefined);
  if (noFlow.sid !== undefined) {
    problems.push(
      `Alice 的浏览器没有进行中的登录，打开 Mallory 做的回调链接，被登录成了 ${await me(noFlow.sid)}：没有找到这个浏览器的流程（pending 是 undefined）时也要拒绝，不能跳过 state 和 code_verifier 的核对`,
    );
  }
  // 授权码被偷：Alice 的授权码落到 Mallory 手里，Mallory 用自己发起的流程（自己的 state、自己的 code_verifier）来用它
  const victim = await startOAuth();
  const stolen = await approve(victim.authorizeUrl, 'sub-alice');
  const attacker = await startOAuth();
  const injected = new URL(stolen);
  injected.searchParams.set('state', attacker.authorizeUrl.searchParams.get('state') ?? '');
  const injection = await callback(injected, attacker.flow);
  if (injection.sid !== undefined) {
    problems.push(
      `Mallory 用偷来的授权码登录成了 ${await me(injection.sid)}：startLogin 要带上 code_challenge，换令牌时带上 code_verifier，授权服务器才能认出授权码不是发给这个流程的`,
    );
  }
  check(problems.length === 0, '第三方登录的这几种攻击都要挡住', '都不能登录', problems.join('；'));
});

test('登录后的回跳地址只能是本站的路径', async () => {
  nowMs = T0;
  const landed = async (returnTo: string) => {
    const { flow, authorizeUrl } = await startOAuth(returnTo);
    const back = await callback(await approve(authorizeUrl, 'sub-bob'), flow);
    return String(back.response.headers.location ?? `HTTP ${back.response.statusCode}`);
  };
  const inside = await landed('/sessions/ses_bob?tab=messages');
  check(
    inside === '/sessions/ses_bob?tab=messages',
    '本站的路径要原样跳回去',
    '/sessions/ses_bob?tab=messages',
    inside,
  );
  const escaped: string[] = [];
  for (const evil of [
    'https://evil.example/login',
    '//evil.example/',
    '/\\evil.example/',
    '/\t/evil.example/',
    'javascript:alert(1)',
    // 路径里的 .、.. 解析时会被归一化：解析完以 // 开头，写进 Location 就成了别的网站
    '/.//evil.example/login',
    '/a/..//evil.example/x',
    '/%2e//evil.example',
  ]) {
    const location = await landed(evil);
    let url: URL | undefined;
    try {
      url = new URL(location, SITE);
    } catch {
      url = undefined;
    }
    if (url === undefined || url.origin !== SITE)
      escaped.push(`${JSON.stringify(evil)} → Location: ${JSON.stringify(location)}`);
  }
  check(
    escaped.length === 0,
    '登录后会跳到 returnTo 指的地方，攻击者可以发一个「先登录再跳到钓鱼网站」的链接。只接受本站的路径，别的回首页。用 new URL(returnTo, 本站地址) 解析后比较来源，不要只看开头的字符；解析时路径里的 . 和 .. 会被归一化，最后要写进 Location 的值也要再解析一次，确认来源还是本站',
    '都跳回本站',
    escaped.join('；'),
  );
});
