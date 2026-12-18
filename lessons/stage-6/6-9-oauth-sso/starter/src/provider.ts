import type { webcrypto } from 'node:crypto';
import { SignJWT, generateKeyPair } from 'jose';
import { challenge, opaque } from './protocol.ts';
import { cookie, json, redirect, setCookie } from './http.ts';

interface Grant {
  client: string;
  subject: string;
  expires: number;
}

interface Code extends Grant {
  callback: string;
  challenge: string;
  nonce: string;
}

interface ProviderOptions {
  now: () => number;
  idTokenSigningKey?: webcrypto.CryptoKey;
  idTokenClaims?: (claims: Record<string, string | number>) => Record<string, string | number>;
}

const idpPath = '/idp';
const subject = 'employee-demo-42';

export async function createProvider({ now, idTokenClaims, idTokenSigningKey }: ProviderOptions) {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const registrations = new Map<string, string>();
  const codes = new Map<string, Code>();
  const pending = new Map<string, Code & { state: string }>();
  const identitySessions = new Map<string, Grant>();
  const access = new Map<string, Grant>();
  const refresh = new Map<string, Grant>();
  const metrics = { prompts: 0, exchanges: 0, refreshes: 0, revocations: 0 };
  const valid = (grant?: Grant) => grant !== undefined && grant.expires > now();

  function issue(grant: Grant) {
    const accessToken = opaque();
    const refreshToken = opaque();
    access.set(accessToken, { ...grant, expires: now() + 30_000 });
    refresh.set(refreshToken, { ...grant, expires: now() + 600_000 });
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: 30,
    };
  }

  function issueCode(request: Code & { state: string }, idpCookie?: string) {
    const code = opaque();
    codes.set(code, { ...request, expires: now() + 60_000 });
    const destination = new URL(request.callback);
    destination.search = new URLSearchParams({ code, state: request.state }).toString();
    return idpCookie ? redirect(destination, idpCookie) : redirect(destination);
  }

  function authorize(request: Request, url: URL) {
    const q = url.searchParams;
    const client = q.get('client_id') ?? '';
    const callback = q.get('redirect_uri') ?? '';
    const nonce = q.get('nonce');
    const state = q.get('state');
    const proof = q.get('code_challenge');
    if (
      registrations.get(client) !== callback ||
      q.get('response_type') !== 'code' ||
      (q.get('scope') ?? '').split(' ').sort().join(' ') !== 'openid policy.read' ||
      !nonce ||
      !state ||
      !proof ||
      !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
      q.get('code_challenge_method') !== 'S256'
    )
      return json({ error: 'invalid_request' }, 400);
    const current = identitySessions.get(cookie(request, 'org_login') ?? '');
    const record = {
      client,
      callback,
      nonce,
      state,
      challenge: proof,
      subject,
      expires: now() + 120_000,
    };
    if (valid(current)) return issueCode(record);
    const interaction = opaque();
    pending.set(interaction, record);
    metrics.prompts += 1;
    return json({ action: '需要模拟身份确认', confirm: '/idp/confirm' }, 401, [
      setCookie('idp_interaction', interaction, idpPath, 120),
    ]);
  }

  function confirm(request: Request) {
    const interaction = cookie(request, 'idp_interaction') ?? '';
    const record = pending.get(interaction);
    pending.delete(interaction);
    if (!record || !valid(record)) return json({ error: 'interaction_required' }, 400);
    const sid = opaque();
    identitySessions.set(sid, { subject, client: '', expires: now() + 900_000 });
    return issueCode(record, setCookie('org_login', sid, idpPath, 900));
  }

  async function token(request: Request, issuer: string) {
    const form = new URLSearchParams(await request.text());
    const client = form.get('client_id') ?? '';
    const invalid = () => json({ error: 'invalid_grant' }, 400);
    if (form.get('grant_type') === 'authorization_code') {
      metrics.exchanges += 1;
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
      };
      const idToken = await new SignJWT(idTokenClaims?.(claims) ?? claims)
        .setProtectedHeader({ alg: 'ES256' })
        .sign(idTokenSigningKey ?? privateKey);
      return json({ ...issue(record), id_token: idToken });
    }
    if (form.get('grant_type') === 'refresh_token') {
      const key = form.get('refresh_token') ?? '';
      const record = refresh.get(key);
      if (!record || !valid(record) || record.client !== client) return invalid();
      refresh.delete(key);
      metrics.refreshes += 1;
      return json(issue(record));
    }
    return json({ error: 'unsupported_grant_type' }, 400);
  }

  async function handle(request: Request) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === 'GET') {
      if (pathname === '/idp/authorize') return authorize(request, url);
      if (pathname === '/idp/policy') {
        const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? '';
        if (!valid(access.get(bearer))) {
          const rejected = json({ error: 'invalid_token' }, 401);
          rejected.headers.set(
            'WWW-Authenticate',
            bearer ? 'Bearer error="invalid_token"' : 'Bearer',
          );
          return rejected;
        }
        return json({
          library: 'travel',
          document: 'expense-policy',
          version: 2,
          nightlyLimit: 650,
        });
      }
    }
    if (request.method === 'POST') {
      if (pathname === '/idp/token') return token(request, url.origin);
      if (pathname === '/idp/revoke') {
        const form = new URLSearchParams(await request.text());
        const key = form.get('token') ?? '';
        if (refresh.get(key)?.client === form.get('client_id')) {
          refresh.delete(key);
          metrics.revocations += 1;
        }
        return json({});
      }
      if (request.headers.get('origin') !== url.origin)
        return json({ error: 'origin_mismatch' }, 403);
      if (pathname === '/idp/confirm') return confirm(request);
      if (pathname === '/idp/signout') {
        identitySessions.delete(cookie(request, 'org_login') ?? '');
        return json({ signedIn: false }, 200, [setCookie('org_login', '', idpPath, 0)]);
      }
    }
    return json({ error: 'not_found' }, 404);
  }

  return { handle, publicKey, registrations, metrics };
}
