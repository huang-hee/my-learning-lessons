// 另一种写法：密钥放在表单里，公钥自己缓存，ID Token 和登出通知共用一个核验函数，声明逐项手写核对
import { createLocalJWKSet, errors, jwtVerify } from 'jose';
import type { JWTPayload, JWTVerifyGetKey } from 'jose';
import { challenge, opaque } from './protocol.ts';
import type {
  Attempt,
  Client,
  ClientConfig,
  DiscoveryDocument,
  ProviderMetadata,
  Session,
  TokenResponse,
} from './protocol.ts';

function publicKeys(uri: string): JWTVerifyGetKey {
  let local: ReturnType<typeof createLocalJWKSet> | undefined;
  const load = async () => {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('取不到公钥');
    local = createLocalJWKSet((await response.json()) as Parameters<typeof createLocalJWKSet>[0]);
    return local;
  };
  return async (header, token) => {
    try {
      return await (local ?? (await load()))(header, token);
    } catch (error) {
      if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
      return (await load())(header, token);
    }
  };
}

export const discover = async (config: ClientConfig): Promise<ProviderMetadata> => {
  const slash = config.issuer.endsWith('/') ? '' : '/';
  const response = await fetch(config.issuer + slash + '.well-known/openid-configuration');
  const found = (await response.json()) as DiscoveryDocument;
  if (!response.ok || found.issuer !== config.issuer) throw new Error('发现文档不能用');
  return {
    authorizationEndpoint: found.authorization_endpoint,
    tokenEndpoint: found.token_endpoint,
    revocationEndpoint: found.revocation_endpoint,
    keys: publicKeys(found.jwks_uri),
  };
};

export const begin = (client: Client) => {
  const attempt: Attempt = {
    state: opaque(),
    nonce: opaque(),
    verifier: opaque() + opaque(),
    expiresAt: client.now() + 60_000,
  };
  const url = new URL(client.provider.authorizationEndpoint);
  url.searchParams.append('client_id', client.id);
  url.searchParams.append('redirect_uri', client.callback);
  url.searchParams.append('response_type', 'code');
  url.searchParams.append('scope', 'policy.read openid');
  url.searchParams.append('state', attempt.state);
  url.searchParams.append('nonce', attempt.nonce);
  url.searchParams.append('code_challenge_method', 'S256');
  url.searchParams.append('code_challenge', challenge(attempt.verifier));
  return { attempt, url };
};

const post = (client: Client, endpoint: string, fields: Record<string, string>) =>
  fetch(endpoint, {
    method: 'POST',
    body: new URLSearchParams({ ...fields, client_id: client.id, client_secret: client.secret }),
  });

/** 签名、签发者、受众和时间都合格才返回内容 */
async function claimsOf(client: Client, token: string): Promise<JWTPayload | undefined> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, client.provider.keys, {
      algorithms: ['ES256', 'RS256'],
      currentDate: new Date(client.now()),
      clockTolerance: 60,
    }));
  } catch (error) {
    if (error instanceof errors.JOSEError) return undefined;
    throw error;
  }
  const audience = [payload.aud ?? []].flat();
  const seconds = client.now() / 1000;
  if (payload.iss !== client.issuer || !audience.includes(client.id)) return undefined;
  if (audience.length > 1 && payload['azp'] !== client.id) return undefined;
  if (payload.exp === undefined || payload.iat === undefined) return undefined;
  return Math.abs(seconds - payload.iat) <= 300 ? payload : undefined;
}

export async function complete(
  client: Client,
  attempt: Attempt | undefined,
  params: URLSearchParams,
): Promise<Session | null> {
  const only = (name: string) => {
    const [value, ...rest] = params.getAll(name);
    return rest.length === 0 ? value : undefined;
  };
  const code = only('code');
  const mine = attempt !== undefined && only('state') === attempt.state;
  if (!mine || !code || params.has('error') || client.now() > attempt.expiresAt) return null;

  const response = await post(client, client.provider.tokenEndpoint, {
    grant_type: 'authorization_code',
    code,
    code_verifier: attempt.verifier,
    redirect_uri: client.callback,
  });
  const answer = await response.text();
  if (response.status === 400 && answer.includes('"invalid_grant"')) return null;
  if (!response.ok) throw new Error(answer);
  const tokens = JSON.parse(answer) as TokenResponse;
  const claims = await claimsOf(client, tokens.id_token ?? '');
  if (!claims?.sub || claims['nonce'] !== attempt.nonce) return null;
  return {
    identity: {
      issuer: client.issuer,
      subject: claims.sub,
      sid: claims['sid'] as string | undefined,
    },
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessExpiresAt: client.now() + 1000 * (tokens.expires_in || 30),
  };
}

export async function renew(client: Client, session: Session): Promise<Session | null> {
  if (session.accessExpiresAt > client.now()) return session;
  if (session.refreshToken === undefined) return null;
  const response = await post(client, client.provider.tokenEndpoint, {
    grant_type: 'refresh_token',
    refresh_token: session.refreshToken,
  });
  const text = await response.text();
  if (response.status === 400 && text.includes('"invalid_grant"')) return null;
  if (!response.ok) throw new Error(text);
  const tokens = JSON.parse(text) as TokenResponse;
  const updated = structuredClone(session);
  updated.accessToken = tokens.access_token;
  if (tokens.refresh_token) updated.refreshToken = tokens.refresh_token;
  updated.accessExpiresAt = client.now() + 1000 * (tokens.expires_in || 30);
  return updated;
}

export const revoke = async (client: Client, session: Session): Promise<boolean> => {
  const endpoint = client.provider.revocationEndpoint;
  if (endpoint === undefined || session.refreshToken === undefined) return false;
  return (await post(client, endpoint, { token: session.refreshToken })).ok;
};

export async function verifyLogout(client: Client, logoutToken: string) {
  const claims = await claimsOf(client, logoutToken);
  const events = Object.keys((claims?.['events'] as object | undefined) ?? {});
  if (!claims || claims['nonce'] !== undefined || !claims.jti) return null;
  if (!events.includes('http://schemas.openid.net/event/backchannel-logout')) return null;
  const found: { subject?: string; sid?: string } = {};
  if (claims.sub) found.subject = claims.sub;
  if (typeof claims['sid'] === 'string') found.sid = claims['sid'];
  return found.subject || found.sid ? found : null;
}
