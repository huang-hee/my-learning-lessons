// 课内的模拟身份方：只监听 127.0.0.1，人员、令牌和签名密钥都在内存里。不用改，也不是真实身份平台的实现。
import type { webcrypto } from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { JWK, JWTPayload } from 'jose';
import { cookie, json, redirect, setCookie } from './http.ts';
import { challenge, opaque } from './protocol.ts';
import type { DiscoveryDocument, TokenResponse } from './protocol.ts';

interface Registration {
  secret: string;
  callback: string;
  /** 登记了这个地址，身份方退出时才会通知它 */
  backchannelLogout?: string;
}

interface Grant {
  client: string;
  subject: string;
  sid: string;
  expires: number;
  /** 同一次登录换出来的所有刷新令牌属于一个家族 */
  family: string;
}

interface CodeRecord extends Grant {
  callback: string;
  challenge: string;
  nonce: string;
}

interface IdentitySession {
  subject: string;
  sid: string;
  expires: number;
  /** 这次身份确认被哪些应用用过，退出时逐个通知 */
  clients: Set<string>;
}

type AuthorizeRequest = Pick<CodeRecord, 'client' | 'callback' | 'challenge' | 'nonce'> & {
  state: string;
  expires: number;
};

export interface ProviderOptions {
  now: () => number;
  /** 各端点放在哪个路径下 */
  endpointPrefix?: string;
  /** 签发者以斜杠结尾，有的平台就是这样 */
  trailingSlash?: boolean;
  /** 发现文档里写的签发者，用来演示配错地址 */
  announcedIssuer?: string;
  /** 刷新时要不要换新的刷新令牌 */
  rotateRefreshTokens?: boolean;
  /** 改写签名前的 ID Token 内容 */
  idTokenClaims?: (claims: JWTPayload) => JWTPayload;
  /** 用别的私钥签 ID Token，kid 不变 */
  idTokenSigningKey?: webcrypto.CryptoKey;
  /** 改写令牌端点的成功响应 */
  tokenResponse?: (body: TokenResponse) => object;
}

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
export const defaultEmployee = 'employee-demo-42';

export async function createProvider(origin: string, options: ProviderOptions) {
  const { now, endpointPrefix = '/idp/oauth2', rotateRefreshTokens = true } = options;
  const issuer = `${origin}/idp${options.trailingSlash ? '/' : ''}`;
  const registrations = new Map<string, Registration>();
  const codes = new Map<string, CodeRecord>();
  const pending = new Map<string, AuthorizeRequest>();
  const identitySessions = new Map<string, IdentitySession>();
  const access = new Map<string, Grant>();
  const refresh = new Map<string, Grant>();
  const usedRefresh = new Map<string, string>();
  const metrics = {
    prompts: 0,
    exchanges: 0,
    refreshes: 0,
    revocations: 0,
    rejectedClients: 0,
    reusedRefreshTokens: 0,
    keyFetches: 0,
  };
  const valid = (grant?: { expires: number }) => grant !== undefined && grant.expires > now();

  // #region keys
  const keys: { kid: string; privateKey: webcrypto.CryptoKey; jwk: JWK }[] = [];
  async function publishKey() {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const kid = `key-${keys.length + 1}`;
    const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
    keys.push({ kid, privateKey, jwk });
    return kid;
  }
  const published = new Set([await publishKey()]);
  let signing = 'key-1';
  const control = {
    /** 令牌端点接下来的请求都由它应答，用来演示身份方出故障；返回 Response.error() 就断开连接 */
    tokenFault: undefined as (() => Response) | undefined,
    /** 公钥地址、撤销端点出故障，用法相同 */
    keysFault: undefined as (() => Response) | undefined,
    revokeFault: undefined as (() => Response) | undefined,
    /** 先把新公钥放进公钥集合，旧的照样签 */
    async publishNextKey() {
      const kid = await publishKey();
      published.add(kid);
      return kid;
    },
    signWith(kid: string) {
      signing = kid;
    },
    unpublish(kid: string) {
      published.delete(kid);
    },
  };
  function sign(claims: JWTPayload, typ: string, key?: webcrypto.CryptoKey) {
    const current = keys.find(({ kid }) => kid === signing);
    if (!current) throw new Error('没有可用的签名密钥');
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: current.kid, typ })
      .sign(key ?? current.privateKey);
  }
  // #endregion keys

  // #region discovery
  function discovery(): DiscoveryDocument {
    const endpoint = (name: string) => `${origin}${endpointPrefix}/${name}`;
    return {
      issuer: options.announcedIssuer ?? issuer,
      authorization_endpoint: endpoint('authorize'),
      token_endpoint: endpoint('token'),
      revocation_endpoint: endpoint('revoke'),
      jwks_uri: endpoint('keys'),
      scopes_supported: ['openid', 'policy.read'],
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      id_token_signing_alg_values_supported: ['ES256'],
      backchannel_logout_supported: true,
    };
  }
  // #endregion discovery

  function issue(grant: Grant, presented?: string): TokenResponse {
    const accessToken = opaque();
    access.set(accessToken, { ...grant, expires: now() + 30_000 });
    const body = { access_token: accessToken, token_type: 'Bearer', expires_in: 30 };
    if (presented && !rotateRefreshTokens) return body;
    if (presented) {
      refresh.delete(presented);
      usedRefresh.set(presented, grant.family);
    }
    const refreshToken = opaque();
    refresh.set(refreshToken, { ...grant, expires: now() + 3_600_000 });
    return { ...body, refresh_token: refreshToken };
  }

  function issueCode(request: AuthorizeRequest, session: IdentitySession, idpCookie?: string) {
    const code = opaque();
    session.clients.add(request.client);
    codes.set(code, {
      ...request,
      subject: session.subject,
      sid: session.sid,
      family: opaque(),
      expires: now() + 60_000,
    });
    const destination = new URL(request.callback);
    destination.search = new URLSearchParams({ code, state: request.state }).toString();
    return idpCookie ? redirect(destination, idpCookie) : redirect(destination);
  }

  function authorize(request: Request, url: URL) {
    const q = url.searchParams;
    const client = q.get('client_id') ?? '';
    const callback = q.get('redirect_uri') ?? '';
    // 回调地址没登记时不能跳转：错误只能显示在身份方自己的页面上
    if (registrations.get(client)?.callback !== callback) {
      return json({ error: 'redirect_uri_mismatch' }, 400);
    }
    const nonce = q.get('nonce');
    const state = q.get('state');
    const proof = q.get('code_challenge') ?? '';
    if (
      q.get('response_type') !== 'code' ||
      (q.get('scope') ?? '').split(' ').sort().join(' ') !== 'openid policy.read' ||
      !nonce ||
      !state ||
      !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
      q.get('code_challenge_method') !== 'S256'
    )
      return json({ error: 'invalid_request' }, 400);
    const record = { client, callback, nonce, state, challenge: proof, expires: now() + 120_000 };
    const current = identitySessions.get(cookie(request, 'org_login') ?? '');
    if (current && valid(current)) return issueCode(record, current);
    const interaction = opaque();
    pending.set(interaction, record);
    metrics.prompts += 1;
    return json({ action: '需要模拟身份确认', confirm: '/idp/confirm' }, 401, [
      setCookie('idp_interaction', interaction, '/idp', 120),
    ]);
  }

  async function confirm(request: Request) {
    const form = new URLSearchParams(await request.text());
    const interaction = cookie(request, 'idp_interaction') ?? '';
    const record = pending.get(interaction);
    pending.delete(interaction);
    if (!record || !valid(record)) return json({ error: 'interaction_required' }, 400);
    const session: IdentitySession = {
      subject: form.get('employee') ?? defaultEmployee,
      sid: opaque(),
      expires: now() + 900_000,
      clients: new Set(),
    };
    const id = opaque();
    identitySessions.set(id, session);
    return issueCode(record, session, setCookie('org_login', id, '/idp', 900));
  }

  // #region client-auth
  /** 认出是哪个应用在请求：两种写法都收，密钥不对返回 null */
  function authenticate(request: Request, form: URLSearchParams) {
    let id = form.get('client_id') ?? '';
    let secret = form.get('client_secret') ?? '';
    const basic = request.headers.get('authorization')?.match(/^Basic (.+)$/i)?.[1];
    if (basic) {
      const pair = Buffer.from(basic, 'base64').toString('utf8');
      const colon = pair.indexOf(':');
      try {
        // 先按表单规则解码：+ 是空格，%3A 是冒号
        const decode = (text: string) => decodeURIComponent(text.replaceAll('+', ' '));
        id = decode(pair.slice(0, colon));
        secret = decode(pair.slice(colon + 1));
      } catch {
        id = '';
      }
    }
    if (secret && registrations.get(id)?.secret === secret) return id;
    metrics.rejectedClients += 1;
    return null;
  }
  // #endregion client-auth

  async function token(request: Request) {
    metrics.exchanges += 1;
    if (control.tokenFault) return control.tokenFault();
    const form = new URLSearchParams(await request.text());
    const client = authenticate(request, form);
    if (client === null) return json({ error: 'invalid_client' }, 401);
    const reply = (body: TokenResponse) => json(options.tokenResponse?.(body) ?? body);
    const invalid = () => json({ error: 'invalid_grant' }, 400);

    if (form.get('grant_type') === 'authorization_code') {
      const code = form.get('code') ?? '';
      const record = codes.get(code);
      if (
        !record ||
        !valid(record) ||
        record.client !== client ||
        record.callback !== form.get('redirect_uri') ||
        record.challenge !== challenge(form.get('code_verifier') ?? '')
      )
        return invalid();
      codes.delete(code);
      const iat = Math.floor(now() / 1000);
      const claims = {
        iss: issuer,
        sub: record.subject,
        aud: client,
        iat,
        exp: iat + 120,
        nonce: record.nonce,
        sid: record.sid,
      };
      const idToken = await sign(
        options.idTokenClaims?.(claims) ?? claims,
        'JWT',
        options.idTokenSigningKey,
      );
      return reply({ ...issue(record), id_token: idToken });
    }
    if (form.get('grant_type') !== 'refresh_token') {
      return json({ error: 'unsupported_grant_type' }, 400);
    }
    // #region reuse
    const presented = form.get('refresh_token') ?? '';
    const reusedFamily = usedRefresh.get(presented);
    if (reusedFamily) {
      // 用过的刷新令牌又出现了：分不清来的是应用还是小偷，把这个家族全部作废
      metrics.reusedRefreshTokens += 1;
      for (const store of [refresh, access]) {
        for (const [key, grant] of store) if (grant.family === reusedFamily) store.delete(key);
      }
      return invalid();
    }
    // #endregion reuse
    const record = refresh.get(presented);
    if (!record || !valid(record) || record.client !== client) return invalid();
    metrics.refreshes += 1;
    return reply(issue(record, presented));
  }

  async function revoke(request: Request) {
    if (control.revokeFault) return control.revokeFault();
    const form = new URLSearchParams(await request.text());
    const client = authenticate(request, form);
    if (client === null) return json({ error: 'invalid_client' }, 401);
    const key = form.get('token') ?? '';
    if (refresh.get(key)?.client === client) {
      refresh.delete(key);
      metrics.revocations += 1;
    }
    // RFC 7009：令牌本来就不存在也回 200，调用方要的结果已经达到了
    return json({});
  }

  // #region logout-token
  function logoutToken(client: string, claims: JWTPayload, key?: webcrypto.CryptoKey) {
    const iat = Math.floor(now() / 1000);
    const base = { iss: issuer, aud: client, iat, exp: iat + 120, jti: opaque() };
    return sign({ ...base, events: { [LOGOUT_EVENT]: {} }, ...claims }, 'logout+jwt', key);
  }

  async function notify(clients: Iterable<string>, claims: JWTPayload) {
    const results: Record<string, number> = {};
    for (const client of clients) {
      const url = registrations.get(client)?.backchannelLogout;
      if (!url) continue;
      const response = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ logout_token: await logoutToken(client, claims) }),
        signal: AbortSignal.timeout(5000),
      });
      results[client] = response.status;
    }
    return results;
  }
  // #endregion logout-token

  /** 用户在身份方点了退出：只结束这一次身份确认带出来的会话 */
  async function signout(request: Request) {
    const id = cookie(request, 'org_login') ?? '';
    const session = identitySessions.get(id);
    identitySessions.delete(id);
    const notified = session ? await notify(session.clients, { sid: session.sid }) : {};
    return json({ signedIn: false, notified }, 200, [setCookie('org_login', '', '/idp', 0)]);
  }

  /** 管理员停用一个员工：他的身份方会话和刷新令牌全部作废，再通知每个应用 */
  async function disable(subject: string) {
    for (const [id, session] of identitySessions) {
      if (session.subject === subject) identitySessions.delete(id);
    }
    for (const [key, grant] of refresh) if (grant.subject === subject) refresh.delete(key);
    return notify(registrations.keys(), { sub: subject });
  }

  function policy(request: Request) {
    const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? '';
    if (!valid(access.get(bearer))) {
      const rejected = json({ error: 'invalid_token' }, 401);
      rejected.headers.set('WWW-Authenticate', bearer ? 'Bearer error="invalid_token"' : 'Bearer');
      return rejected;
    }
    return json({ library: 'travel', document: 'expense-policy', version: 2, nightlyLimit: 650 });
  }

  async function handle(request: Request) {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname}`;
    if (action === 'GET /idp/.well-known/openid-configuration') return json(discovery());
    if (action === `GET ${endpointPrefix}/authorize`) return authorize(request, url);
    if (action === `GET ${endpointPrefix}/keys`) {
      metrics.keyFetches += 1;
      if (control.keysFault) return control.keysFault();
      return json({ keys: keys.filter(({ kid }) => published.has(kid)).map(({ jwk }) => jwk) });
    }
    if (action === 'GET /policy') return policy(request);
    if (action === `POST ${endpointPrefix}/token`) return token(request);
    if (action === `POST ${endpointPrefix}/revoke`) return revoke(request);
    if (action === 'POST /idp/confirm' || action === 'POST /idp/signout') {
      if (request.headers.get('origin') !== url.origin) {
        return json({ error: 'origin_mismatch' }, 403);
      }
      return action.endsWith('confirm') ? confirm(request) : signout(request);
    }
    return json({ error: 'not_found' }, 404);
  }

  return { issuer, handle, registrations, metrics, control, logoutToken, disable };
}
