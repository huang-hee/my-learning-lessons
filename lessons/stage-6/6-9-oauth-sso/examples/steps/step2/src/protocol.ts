import { createHash, randomBytes } from 'node:crypto';
import type { webcrypto } from 'node:crypto';

export interface Client {
  issuer: string;
  id: string;
  callback: string;
  verificationKey: webcrypto.CryptoKey;
  now: () => number;
}

export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  expiresAt: number;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
}

export interface Session {
  identity: { issuer: string; subject: string };
  tokens: Tokens;
  accessExpiresAt: number;
}

export const opaque = () => randomBytes(32).toString('base64url');
export const challenge = (value: string) => createHash('sha256').update(value).digest('base64url');

export function providerPost(
  client: Client,
  path: 'token' | 'revoke',
  fields: Record<string, string>,
) {
  return fetch(new URL(`idp/${path}`, client.issuer), {
    method: 'POST',
    body: new URLSearchParams({ ...fields, client_id: client.id }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}

export async function readTokens(
  response: Response,
): Promise<(Tokens & { id_token?: string }) | null> {
  if (!response.ok) return null;
  const body = (await response.json()) as Partial<Tokens & { id_token: string }>;
  if (
    typeof body.access_token !== 'string' ||
    !body.access_token ||
    typeof body.refresh_token !== 'string' ||
    !body.refresh_token ||
    typeof body.expires_in !== 'number' ||
    !Number.isFinite(body.expires_in) ||
    body.expires_in <= 0 ||
    body.token_type !== 'Bearer'
  )
    return null;
  const { access_token, refresh_token, expires_in, token_type, id_token } = body;
  return {
    access_token,
    refresh_token,
    expires_in,
    token_type,
    ...(typeof id_token === 'string' && { id_token }),
  };
}

export function sessionTokens(tokens: Tokens): Tokens {
  const { access_token, refresh_token, expires_in, token_type } = tokens;
  return { access_token, refresh_token, expires_in, token_type };
}
