// #region step1-imports
import { challenge, opaque } from './protocol.ts';
import type { Attempt, Client, Session } from './protocol.ts';
// #endregion step1-imports

// #region begin
export function begin(client: Client) {
  const attempt: Attempt = {
    state: opaque(),
    nonce: opaque(),
    verifier: opaque(),
    expiresAt: client.now() + 120_000,
  };
  const url = new URL('idp/authorize', client.issuer);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.id,
    redirect_uri: client.callback,
    scope: 'openid policy.read',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: challenge(attempt.verifier),
    code_challenge_method: 'S256',
  }).toString();
  return { attempt, url };
}
// #endregion begin

export function complete(
  _client: Client,
  _attempt: Attempt | undefined,
  _params: URLSearchParams,
): Promise<Session | null> {
  // 起始代码先拒绝回调，避免在校验实现之前建立会话。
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
