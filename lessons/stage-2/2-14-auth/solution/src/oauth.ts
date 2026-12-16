import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// region types
export interface OAuthConfig {
  /** 授权服务器的地址，/authorize、/token、/userinfo 都在它下面 */
  issuer: string;
  clientId: string;
  /** 授权服务器登记过的回调地址，必须一字不差 */
  redirectUri: string;
  fetch?: typeof fetch;
}

/** 跳去授权服务器之前记下的东西，存在服务端，用 Cookie 里的随机编号找回来 */
export interface PendingLogin {
  state: string;
  codeVerifier: string;
  returnTo: string;
}

export interface OAuthClient {
  /** 生成跳转到授权服务器的地址，以及回来时要核对的东西 */
  start(returnTo: string | undefined): { url: string; pending: PendingLogin };
  /** 处理回调：核对 state、用授权码和 code_verifier 换令牌、取用户编号。任何一步不对都抛错 */
  finish(
    query: Record<string, string | undefined>,
    pending: PendingLogin | undefined,
  ): Promise<{ subject: string; returnTo: string }>;
}

export class OAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthError';
  }
}
// endregion types

// region return-to
const SITE = 'http://site.invalid';

/**
 * 登录后跳回哪里：只接受本站的路径，别的一律回首页。
 * 用 URL 解析而不是看开头几个字符：//evil.example、/\evil.example、带制表符的写法浏览器都会当成别的网站。
 * 解析时路径里的 .、.. 会被归一化，/.//evil.example 解析完是 //evil.example：
 * 所以要检查的是真正写进 Location 的那个值，把它再解析一次，来源还得是本站
 */
export function safeReturnTo(value: string | undefined): string {
  if (value === undefined) return '/';
  try {
    const url = new URL(value, SITE);
    const location = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === SITE && new URL(location, SITE).origin === SITE ? location : '/';
  } catch {
    return '/';
  }
}
// endregion return-to

// region pkce
/** code_verifier：43 个字符的随机串；code_challenge：它的 SHA-256 再 base64url（RFC 7636 的 S256） */
function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
// endregion pkce

// region start
/** 第一步：生成跳去授权服务器的地址。state、code_verifier 每次都是新的随机串，留在服务端，不跟着地址走 */
export function startLogin(
  config: OAuthConfig,
  returnTo: string | undefined,
): { url: string; pending: PendingLogin } {
  const state = randomBytes(16).toString('base64url');
  const { verifier, challenge } = pkcePair();
  const url = new URL('/authorize', config.issuer);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  return {
    url: url.toString(),
    pending: { state, codeVerifier: verifier, returnTo: safeReturnTo(returnTo) },
  };
}
// endregion start

// region finish
/** 第二步：处理回调。核对 state、用授权码和 code_verifier 换令牌、取用户编号，任何一步不对都抛错 */
export async function finishLogin(
  config: OAuthConfig,
  query: Record<string, string | undefined>,
  pending: PendingLogin | undefined,
): Promise<{ subject: string; returnTo: string }> {
  if (pending === undefined) throw new OAuthError('没有进行中的登录：回调已经用过，或者已经过期');
  if (query['error'] !== undefined) throw new OAuthError(`授权服务器返回错误：${query['error']}`);
  // state 对不上：这个回调不是这个浏览器发起的登录，可能是别人诱导打开的链接，换令牌之前就拒绝
  const { state, code } = query;
  if (state === undefined || !sameString(state, pending.state)) throw new OAuthError('state 不符');
  if (code === undefined) throw new OAuthError('回调里没有授权码');
  const fetchFn = config.fetch ?? fetch;
  const tokenResponse = await fetchFn(new URL('/token', config.issuer), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      code_verifier: pending.codeVerifier,
    }),
  });
  if (!tokenResponse.ok) throw new OAuthError(`换令牌失败：HTTP ${tokenResponse.status}`);
  const { access_token: accessToken } = (await tokenResponse.json()) as { access_token?: string };
  const userResponse = await fetchFn(new URL('/userinfo', config.issuer), {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!userResponse.ok) throw new OAuthError(`取用户信息失败：HTTP ${userResponse.status}`);
  const { sub } = (await userResponse.json()) as { sub?: unknown };
  if (typeof sub !== 'string') throw new OAuthError('用户信息里没有 sub');
  return { subject: sub, returnTo: pending.returnTo };
}
// endregion finish

/** app 用的客户端：把配置绑定好 */
export function createOAuthClient(config: OAuthConfig): OAuthClient {
  return {
    start: (returnTo) => startLogin(config, returnTo),
    finish: (query, pending) => finishLogin(config, query, pending),
  };
}
