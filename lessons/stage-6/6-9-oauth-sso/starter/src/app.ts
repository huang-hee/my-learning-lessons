import type * as Flow from './index.ts';
import { cookie, json, redirect, setCookie } from './http.ts';
import { opaque } from './protocol.ts';
import type { Attempt, Client, Session } from './protocol.ts';

export type LessonFlow = Pick<typeof Flow, 'begin' | 'complete' | 'renew' | 'revoke'>;

interface ActiveSession {
  session: Session;
  expires: number;
  renewing?: Promise<Session | null>;
}

export function createApp(client: Client, flow: LessonFlow) {
  const path = new URL(client.callback).pathname.replace(/\/callback$/, '');
  const attempts = new Map<string, Attempt>();
  const sessions = new Map<string, ActiveSession>();
  const anonymous = () => json({ signedIn: false }, 401);

  return async (request: Request) => {
    const url = new URL(request.url);
    const route = url.pathname.slice(path.length);
    const sid = cookie(request, 'app_session') ?? '';
    const active = sessions.get(sid);
    const transaction = cookie(request, 'login_attempt') ?? '';

    if (request.method === 'GET' && route === '/login') {
      attempts.delete(transaction);
      const { url: authorize, attempt } = flow.begin(client);
      const id = opaque();
      attempts.set(id, attempt);
      return redirect(authorize, setCookie('login_attempt', id, path, 120));
    }

    if (request.method === 'GET' && route === '/callback') {
      const attempt = attempts.get(transaction);
      attempts.delete(transaction);
      const clearAttempt = setCookie('login_attempt', '', path, 0);
      const session = await flow.complete(client, attempt, url.searchParams);
      if (!session) return json({ error: 'callback_rejected' }, 400, [clearAttempt]);
      const id = opaque();
      sessions.delete(sid);
      sessions.set(id, { session, expires: client.now() + 600_000 });
      return redirect(`${path}/me`, clearAttempt, setCookie('app_session', id, path, 600));
    }

    if (request.method === 'POST' && route === '/logout') {
      if (request.headers.get('origin') !== url.origin)
        return json({ error: 'origin_mismatch' }, 403);
      sessions.delete(sid);
      attempts.delete(transaction);
      const cleared = [
        setCookie('app_session', '', path, 0),
        setCookie('login_attempt', '', path, 0),
      ];
      try {
        const session = active && ((await active.renewing) ?? active.session);
        const revoked = session === undefined || (await flow.revoke(client, session));
        return json({ signedIn: false, revoked }, revoked ? 200 : 502, cleared);
      } catch {
        return json({ signedIn: false, revoked: false }, 502, cleared);
      }
    }

    if (request.method !== 'GET' || !['/me', '/policy'].includes(route))
      return json({ error: 'not_found' }, 404);
    if (!active || active.expires <= client.now()) {
      sessions.delete(sid);
      return anonymous();
    }
    if (route === '/me') return json({ signedIn: true, ...active.session.identity });

    active.renewing ??= flow.renew(client, active.session);
    try {
      const session = await active.renewing;
      if (!session || sessions.get(sid) !== active) {
        sessions.delete(sid);
        return anonymous();
      }
      active.session = session;
      return await fetch(new URL('idp/policy', client.issuer), {
        headers: { Authorization: `Bearer ${session.tokens.access_token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
    } finally {
      delete active.renewing;
    }
  };
}
