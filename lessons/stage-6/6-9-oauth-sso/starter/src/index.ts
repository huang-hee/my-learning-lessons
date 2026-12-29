import { opaque } from './protocol.ts';
import type { Attempt, Client, ClientConfig, ProviderMetadata, Session } from './protocol.ts';

export function discover(config: ClientConfig): Promise<ProviderMetadata> {
  // 地址是猜的，换一家身份方就不对了
  return Promise.resolve({
    authorizationEndpoint: `${config.issuer}/authorize`,
    tokenEndpoint: `${config.issuer}/token`,
    keys: () => Promise.reject(new Error('还没有读公钥')),
  });
}

export function begin(client: Client) {
  const attempt: Attempt = {
    state: opaque(),
    nonce: opaque(),
    verifier: opaque(),
    expiresAt: client.now() + 120_000,
  };
  const url = new URL(client.provider.authorizationEndpoint);
  return { attempt, url };
}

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
