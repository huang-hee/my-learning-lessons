// #region imports
import { jwtVerify } from 'jose';
import { challenge, opaque, providerPost, readTokens, sessionTokens } from './protocol.ts';
import type { Attempt, Client, Session } from './protocol.ts';
// #endregion imports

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

// #region verify
export async function verifyIdentity(client: Client, idToken: string, nonce: string) {
  try {
    const { payload } = await jwtVerify(idToken, client.verificationKey, {
      algorithms: ['ES256'],
      issuer: client.issuer,
      audience: client.id,
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
      currentDate: new Date(client.now()),
      maxTokenAge: '2 min',
    });
    if (
      payload.nonce !== nonce ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      payload.aud !== client.id
    )
      return null;
    return { issuer: client.issuer, subject: payload.sub };
  } catch {
    return null;
  }
}
// #endregion verify

// #region complete
export async function complete(
  client: Client,
  attempt: Attempt | undefined,
  params: URLSearchParams,
): Promise<Session | null> {
  const [code] = params.getAll('code');
  const states = params.getAll('state');
  if (
    !attempt ||
    client.now() >= attempt.expiresAt ||
    states.length !== 1 ||
    states[0] !== attempt.state ||
    params.has('error') ||
    !code ||
    params.getAll('code').length !== 1
  )
    return null;
  const response = await providerPost(client, 'token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: client.callback,
    code_verifier: attempt.verifier,
  });
  const tokens = await readTokens(response);
  if (!tokens?.id_token) return null;
  const identity = await verifyIdentity(client, tokens.id_token, attempt.nonce);
  if (!identity) return null;
  return {
    identity,
    tokens: sessionTokens(tokens),
    accessExpiresAt: client.now() + tokens.expires_in * 1000,
  };
}
// #endregion complete

// #region renew
export async function renew(client: Client, session: Session): Promise<Session | null> {
  if (client.now() < session.accessExpiresAt) return session;
  const response = await providerPost(client, 'token', {
    grant_type: 'refresh_token',
    refresh_token: session.tokens.refresh_token,
  });
  const tokens = await readTokens(response);
  if (!tokens) return null;
  return {
    identity: session.identity,
    tokens: sessionTokens(tokens),
    accessExpiresAt: client.now() + tokens.expires_in * 1000,
  };
}
// #endregion renew

// #region revoke
export async function revoke(client: Client, session: Session) {
  const response = await providerPost(client, 'revoke', {
    token: session.tokens.refresh_token,
    token_type_hint: 'refresh_token',
  });
  return response.ok;
}
// #endregion revoke
