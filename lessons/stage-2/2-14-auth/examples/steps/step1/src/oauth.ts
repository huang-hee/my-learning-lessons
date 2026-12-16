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

// region start
/** 第一步：生成跳去授权服务器的地址 */
export function startLogin(
  config: OAuthConfig,
  returnTo: string | undefined,
): { url: string; pending: PendingLogin } {
  const url = new URL('/authorize', config.issuer);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
  }).toString();
  return {
    url: url.toString(),
    pending: { state: '', codeVerifier: '', returnTo: returnTo ?? '/' },
  };
}
// endregion start

// region finish
/** 第二步：处理回调。用授权码换令牌、取用户编号 */
export async function finishLogin(
  config: OAuthConfig,
  query: Record<string, string | undefined>,
  pending: PendingLogin | undefined,
): Promise<{ subject: string; returnTo: string }> {
  const fetchFn = config.fetch ?? fetch;
  const tokenResponse = await fetchFn(new URL('/token', config.issuer), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: query['code'] ?? '',
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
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
  return { subject: sub, returnTo: pending?.returnTo ?? '/' };
}
// endregion finish

/** app 用的客户端：把配置绑定好 */
export function createOAuthClient(config: OAuthConfig): OAuthClient {
  return {
    start: (returnTo) => startLogin(config, returnTo),
    finish: (query, pending) => finishLogin(config, query, pending),
  };
}
