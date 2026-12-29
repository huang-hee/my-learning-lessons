// #region imports
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { challenge, isInvalidToken, opaque, postForm, refuse } from './protocol.ts';
import type {
  Attempt,
  Client,
  ClientConfig,
  DiscoveryDocument,
  Identity,
  ProviderMetadata,
  Session,
  TokenResponse,
} from './protocol.ts';
// #endregion imports

// #region discover
export async function discover(config: ClientConfig): Promise<ProviderMetadata> {
  const base = config.issuer.replace(/\/$/, '');
  const response = await fetch(`${base}/.well-known/openid-configuration`, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`发现文档返回 HTTP ${response.status}`);
  const document = (await response.json()) as DiscoveryDocument;
  if (document.issuer !== config.issuer) {
    throw new Error(`签发者对不上：配置的是 ${config.issuer}，文档里是 ${document.issuer}`);
  }
  return {
    authorizationEndpoint: document.authorization_endpoint,
    tokenEndpoint: document.token_endpoint,
    revocationEndpoint: document.revocation_endpoint,
    keys: createRemoteJWKSet(new URL(document.jwks_uri), {
      cooldownDuration: config.jwksCooldown,
    }),
  };
}
// #endregion discover

// #region begin
export function begin(client: Client) {
  const attempt: Attempt = {
    state: opaque(),
    nonce: opaque(),
    verifier: opaque(),
    expiresAt: client.now() + 120_000,
  };
  const url = new URL(client.provider.authorizationEndpoint);
  const query = {
    response_type: 'code',
    client_id: client.id,
    redirect_uri: client.callback,
    scope: 'openid policy.read',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: challenge(attempt.verifier),
    code_challenge_method: 'S256',
  };
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return { attempt, url };
}
// #endregion begin

// #region client-auth
function clientAuth(client: Client) {
  // RFC 6749 §2.3.1：编号和密钥先各自按表单编码，再用冒号拼起来做 Base64
  const pair = [client.id, client.secret].map(encodeURIComponent).join(':');
  return { Authorization: `Basic ${Buffer.from(pair).toString('base64')}` };
}
// #endregion client-auth

// #region request-tokens
/** 换到令牌返回响应内容；身份方明确拒绝这份凭据返回 null；其余情况一律抛出 */
async function requestTokens(
  client: Client,
  fields: Record<string, string>,
): Promise<TokenResponse | null> {
  const response = await postForm(client.provider.tokenEndpoint, fields, clientAuth(client));
  const body = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & {
    error?: string;
  };
  if (response.status === 400 && body.error === 'invalid_grant') return refuse(client, body.error);
  if (!response.ok) {
    throw new Error(`令牌端点返回 HTTP ${response.status} ${body.error ?? ''}`);
  }
  if (!body.access_token || body.token_type?.toLowerCase() !== 'bearer') {
    throw new Error('令牌端点的响应里没有可用的 Bearer 令牌');
  }
  return body as TokenResponse;
}

/** 没写 expires_in 时按 60 秒算：早一点刷新，比拿着过期的令牌去访问好 */
function accessExpiresAt(client: Client, tokens: TokenResponse) {
  return client.now() + (tokens.expires_in ?? 60) * 1000;
}
// #endregion request-tokens

// #region verify
export async function verifyIdentity(
  client: Client,
  idToken: string,
  nonce: string,
): Promise<Identity | null> {
  try {
    const { payload } = await jwtVerify(idToken, client.provider.keys, {
      algorithms: ['RS256', 'ES256'],
      issuer: client.issuer,
      audience: client.id,
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
      currentDate: new Date(client.now()),
      clockTolerance: 60,
      maxTokenAge: '2 min',
    });
    const { sub, sid, azp, aud } = payload;
    if (payload['nonce'] !== nonce) return refuse(client, 'nonce');
    if (typeof sub !== 'string' || !sub) return refuse(client, 'sub');
    // 受众不止自己一个时，还要看这份证明是不是应自己的请求签发的
    if (Array.isArray(aud) && aud.length > 1 && azp !== client.id) return refuse(client, 'azp');
    return {
      issuer: client.issuer,
      subject: sub,
      sid: typeof sid === 'string' ? sid : undefined,
    };
  } catch (error) {
    if (isInvalidToken(error)) return refuse(client, error);
    throw error;
  }
}
// #endregion verify

// #region complete
export async function complete(
  client: Client,
  attempt: Attempt | undefined,
  params: URLSearchParams,
): Promise<Session | null> {
  const codes = params.getAll('code');
  const states = params.getAll('state');
  if (!attempt || client.now() >= attempt.expiresAt) return refuse(client, 'login_expired');
  if (states.length !== 1 || states[0] !== attempt.state) return refuse(client, 'state');
  if (params.has('error') || codes.length !== 1 || !codes[0]) return refuse(client, 'code');

  const tokens = await requestTokens(client, {
    grant_type: 'authorization_code',
    code: codes[0],
    redirect_uri: client.callback,
    code_verifier: attempt.verifier,
  });
  if (!tokens) return null;
  if (!tokens.id_token) return refuse(client, 'id_token');
  const identity = await verifyIdentity(client, tokens.id_token, attempt.nonce);
  if (!identity) return null;
  return {
    identity,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessExpiresAt: accessExpiresAt(client, tokens),
  };
}
// #endregion complete

// #region renew
export async function renew(client: Client, session: Session): Promise<Session | null> {
  if (client.now() < session.accessExpiresAt) return session;
  if (!session.refreshToken) return refuse(client, 'refresh_token');
  const tokens = await requestTokens(client, {
    grant_type: 'refresh_token',
    refresh_token: session.refreshToken,
  });
  if (!tokens) return null;
  return {
    identity: session.identity,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? session.refreshToken,
    accessExpiresAt: accessExpiresAt(client, tokens),
  };
}
// #endregion renew

// #region revoke
export async function revoke(client: Client, session: Session): Promise<boolean> {
  const { revocationEndpoint } = client.provider;
  if (!revocationEndpoint || !session.refreshToken) return false;
  const response = await postForm(
    revocationEndpoint,
    { token: session.refreshToken, token_type_hint: 'refresh_token' },
    clientAuth(client),
  );
  return response.ok;
}
// #endregion revoke

// #region verify-logout
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

/** 核验身份方发来的登出通知。合格时返回要结束哪个人、哪一次登录的会话 */
export async function verifyLogout(
  client: Client,
  logoutToken: string,
): Promise<{ subject?: string; sid?: string } | null> {
  try {
    const { payload } = await jwtVerify(logoutToken, client.provider.keys, {
      algorithms: ['RS256', 'ES256'],
      issuer: client.issuer,
      audience: client.id,
      requiredClaims: ['exp', 'iat', 'jti', 'events'],
      currentDate: new Date(client.now()),
      clockTolerance: 60,
      maxTokenAge: '2 min',
    });
    const events = payload['events'];
    if (typeof events !== 'object' || events === null || !(LOGOUT_EVENT in events))
      return refuse(client, 'events');
    if ('nonce' in payload) return refuse(client, 'nonce');
    const subject = typeof payload.sub === 'string' ? payload.sub : '';
    const sid = typeof payload['sid'] === 'string' ? payload['sid'] : '';
    if (!subject && !sid) return refuse(client, 'sub');
    return { ...(subject && { subject }), ...(sid && { sid }) };
  } catch (error) {
    if (isInvalidToken(error)) return refuse(client, error);
    throw error;
  }
}
// #endregion verify-logout
