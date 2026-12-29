// #region step1-imports
import { createRemoteJWKSet } from 'jose';
import { challenge, opaque } from './protocol.ts';
import type {
  Attempt,
  Client,
  ClientConfig,
  DiscoveryDocument,
  ProviderMetadata,
  Session,
} from './protocol.ts';
// #endregion step1-imports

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

export function complete(
  _client: Client,
  _attempt: Attempt | undefined,
  _params: URLSearchParams,
): Promise<Session | null> {
  // 还没有校验，先拒绝所有回调，不建立会话
  void [_client, _attempt, _params];
  return Promise.resolve(null);
}

export function renew(_client: Client, session: Session): Promise<Session | null> {
  void _client;
  return Promise.resolve(session);
}

export function revoke(_client: Client, _session: Session): Promise<boolean> {
  void [_client, _session];
  return Promise.resolve(false);
}

export function verifyLogout(
  _client: Client,
  _logoutToken: string,
): Promise<{ subject?: string; sid?: string } | null> {
  void [_client, _logoutToken];
  return Promise.resolve(null);
}
