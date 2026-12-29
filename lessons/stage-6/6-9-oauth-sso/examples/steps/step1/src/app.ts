import type * as Flow from './index.ts';
import { cookie, json, redirect, setCookie } from './http.ts';
import { opaque } from './protocol.ts';
import type { Attempt, Client, ClientConfig, Identity, Session } from './protocol.ts';
import { safeReturnTo } from './return-to.ts';

export type LessonFlow = Pick<
  typeof Flow,
  'discover' | 'begin' | 'complete' | 'renew' | 'revoke' | 'verifyLogout'
>;

interface ActiveSession {
  session: Session;
  expires: number;
  renewing?: Promise<Session | null>;
}

interface PendingLogin {
  attempt: Attempt;
  returnTo: string;
}

const maxPendingLogins = 1000;

export function createApp(
  config: ClientConfig,
  flow: LessonFlow,
  report: (error: unknown) => void = () => {},
) {
  const { origin, pathname } = new URL(config.callback);
  const path = pathname.replace(/\/callback$/, '');
  const pending = new Map<string, PendingLogin>();
  const sessions = new Map<string, ActiveSession>();
  const anonymous = () => json({ signedIn: false }, 401);
  // 身份方暂时不可用：告诉调用方稍后再试，会话留着
  const unavailable = (error: unknown) => {
    report(error);
    return json({ error: 'identity_provider_unavailable' }, 502);
  };

  // #region connect
  let connecting: Promise<Client> | undefined;
  function connect(): Promise<Client> {
    connecting ??= (async () => ({ ...config, provider: await flow.discover(config) }))();
    // 没取到就清掉，下一个请求重新取；取到了就一直用
    connecting.catch(() => {
      connecting = undefined;
    });
    return connecting;
  }
  // #endregion connect

  // #region remember
  /** /login 不用登录就能访问，记之前先清掉过期的，满了再丢最早的，免得有人循环请求把内存占满 */
  function remember(login: PendingLogin) {
    for (const [id, { attempt }] of pending) {
      if (attempt.expiresAt <= config.now() || pending.size >= maxPendingLogins) pending.delete(id);
      else break;
    }
    const id = opaque();
    pending.set(id, login);
    return id;
  }
  // #endregion remember

  // #region login
  async function login(url: URL, transaction: string) {
    pending.delete(transaction);
    const client = await connect();
    const { url: authorize, attempt } = flow.begin(client);
    const returnTo = safeReturnTo(url.searchParams.get('return_to'), origin, `${path}/me`);
    const id = remember({ attempt, returnTo });
    return redirect(authorize, setCookie('login_attempt', id, path, 120));
  }

  async function callback(url: URL, transaction: string, oldSession: string) {
    const login = pending.get(transaction);
    // 先取出来删掉，再去换令牌：同一次登录最多处理一次回调
    pending.delete(transaction);
    const clearAttempt = setCookie('login_attempt', '', path, 0);
    const session = await flow.complete(await connect(), login?.attempt, url.searchParams);
    if (!session) return json({ error: 'callback_rejected' }, 400, [clearAttempt]);
    sessions.delete(oldSession);
    for (const [id, { expires }] of sessions) if (expires <= config.now()) sessions.delete(id);
    const id = opaque();
    sessions.set(id, { session, expires: config.now() + 600_000 });
    return redirect(
      login?.returnTo ?? `${path}/me`,
      clearAttempt,
      setCookie('app_session', id, path, 600),
    );
  }
  // #endregion login

  // #region policy
  async function policy(sid: string, active: ActiveSession) {
    active.renewing ??= connect().then((client) => flow.renew(client, active.session));
    let session: Session | null;
    try {
      session = await active.renewing;
    } catch (error) {
      return unavailable(error);
    } finally {
      delete active.renewing;
    }
    // 等刷新的时候，会话可能已经被登出删掉了
    if (!session || sessions.get(sid) !== active) {
      sessions.delete(sid);
      return anonymous();
    }
    active.session = session;
    return fetch(new URL('/policy', config.issuer), {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  }
  // #endregion policy

  // #region logout
  async function logout(request: Request, sid: string, transaction: string) {
    if (request.headers.get('origin') !== origin) return json({ error: 'origin_mismatch' }, 403);
    const active = sessions.get(sid);
    sessions.delete(sid);
    pending.delete(transaction);
    const cleared = [
      setCookie('app_session', '', path, 0),
      setCookie('login_attempt', '', path, 0),
    ];
    // 没有东西可撤不算撤销失败：回成功，但写明没有撤销，以及为什么
    const nothingToRevoke = (reason: string) =>
      json({ signedIn: false, revoked: false, reason }, 200, cleared);
    if (!active) return nothingToRevoke('no_session');
    try {
      const session = (await active.renewing) ?? active.session;
      if (!session.refreshToken) return nothingToRevoke('no_refresh_token');
      const client = await connect();
      if (!client.provider.revocationEndpoint) return nothingToRevoke('no_revocation_endpoint');
      const revoked = await flow.revoke(client, session);
      if (!revoked) report(new Error('没有撤销成功，revoke 返回了 false'));
      return json({ signedIn: false, revoked }, revoked ? 200 : 502, cleared);
    } catch (error) {
      report(error);
      return json({ signedIn: false, revoked: false }, 502, cleared);
    }
  }
  // #endregion logout

  // #region backchannel
  /** 身份方的服务器直接发来的，没有 Cookie，也没有 Origin：能不能信只看 logout_token */
  async function backchannelLogout(request: Request) {
    const token = new URLSearchParams(await request.text()).get('logout_token') ?? '';
    const ended = await flow.verifyLogout(await connect(), token);
    if (!ended) return json({ error: 'invalid_logout_token' }, 400);
    const { subject, sid } = ended;
    const find = (matches: (identity: Identity) => boolean) =>
      [...sessions].filter(([, { session }]) => matches(session.identity));
    // 有 sid 指的是那一次登录，没有 sid 才是这个人的全部会话
    let ending = find((user) => (sid ? user.sid === sid : user.subject === subject));
    if (sid && ending.length === 0) {
      // 没找到：记着别的 sid 的会话肯定不是它，不动；没记 sid 的说不准
      const unsure = find((user) => !user.sid);
      if (!subject && unsure.length > 0) {
        report(new Error('只拿到 sid，没有 sub，有会话没记 sid，认不出要结束哪个'));
        return json({ error: 'session_not_identified' }, 400);
      }
      // 说不准又是这个人的，就结束：宁可多登出，不能没登出却回成功
      ending = unsure.filter(([, { session }]) => session.identity.subject === subject);
    }
    for (const [id] of ending) sessions.delete(id);
    return json({});
  }
  // #endregion backchannel

  async function route(request: Request) {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname.slice(path.length)}`;
    const sid = cookie(request, 'app_session') ?? '';
    const transaction = cookie(request, 'login_attempt') ?? '';
    if (action === 'GET /login') return login(url, transaction);
    if (action === 'GET /callback') return callback(url, transaction, sid);
    if (action === 'POST /logout') return logout(request, sid, transaction);
    if (action === 'POST /backchannel-logout') return backchannelLogout(request);
    if (action !== 'GET /me' && action !== 'GET /policy') return json({ error: 'not_found' }, 404);

    const active = sessions.get(sid);
    if (!active || active.expires <= config.now()) {
      sessions.delete(sid);
      return anonymous();
    }
    if (action === 'GET /policy') return policy(sid, active);
    const { issuer, subject } = active.session.identity;
    return json({ signedIn: true, issuer, subject });
  }

  return (request: Request) => route(request).catch(unavailable);
}
