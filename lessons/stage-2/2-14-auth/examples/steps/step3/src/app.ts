// 本课的服务：密码登录、登录会话、第三方登录，/api 下的接口要先登录。
// 这个文件是现成的，练习里只改 GET /api/sessions/:id 那一处。
// region imports
import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { parseCookies } from './cookies.ts';
import { registerErrorHandler } from './error-handler.ts';
import { AppError, invalidRequest, notFound } from './errors.ts';
import { verifyJwt } from './jwt.ts';
import {
  clearSessionCookie,
  createLoginSessions,
  SESSION_COOKIE,
  sessionCookie,
} from './login-sessions.ts';
import type { OAuthClient, PendingLogin } from './oauth.ts';
import { authenticate, DEFAULT_PARAMS, type PasswordParams } from './passwords.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** 通过鉴权后的用户编号 */
    userId: string;
  }
}

export interface AppOptions {
  pool: Pool;
  oauth: OAuthClient;
  /** 校验访问令牌（JWT）用的 HS256 密钥和本服务的受众标识 */
  accessTokens: { secret: Uint8Array; audience: string };
  /** 登录会话的有效期，默认 8 小时 */
  sessionTtlMs?: number;
  passwordParams?: PasswordParams;
  now?: () => Date;
}

const FLOW_COOKIE = 'oauth_flow';
/** 进行中的第三方登录最多记多少个：/oauth/start 不用登录就能访问，不设上限的话，连发请求就能把内存撑满 */
const MAX_FLOWS = 10_000;
const unauthorized = (message: string) => new AppError('unauthorized', message, 401);
// endregion imports

// region build
export function buildApp(options: AppOptions): FastifyInstance {
  const { pool, oauth } = options;
  const now = options.now ?? (() => new Date());
  const ttlMs = options.sessionTtlMs ?? 8 * 60 * 60 * 1000;
  const loginSessions = createLoginSessions(pool, { ttlMs, now });
  /** 进行中的第三方登录：Cookie 里只放随机编号，state、code_verifier 留在服务端，10 分钟后作废 */
  const flows = new Map<string, PendingLogin & { expiresAt: number }>();
  const app = Fastify();
  registerErrorHandler(app);
  // 401 都带上 WWW-Authenticate：/api 也接受 Bearer 访问令牌
  app.addHook('onSend', async (_request, reply) => {
    if (reply.statusCode === 401) void reply.header('WWW-Authenticate', 'Bearer');
  });

  const findUser = async (username: string) => {
    const result = await pool.query<{ id: string; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE username = $1',
      [username],
    );
    const row = result.rows[0];
    return row === undefined ? null : { id: row.id, passwordHash: row.password_hash };
  };
  const cookie = (request: FastifyRequest, name: string) =>
    parseCookies(request.headers.cookie).get(name);
  // endregion build

  // region login
  app.post('/login', async (request, reply) => {
    const body = request.body as { username?: unknown; password?: unknown } | undefined;
    if (typeof body?.username !== 'string' || typeof body.password !== 'string') {
      throw invalidRequest(['username', 'password'], '用户名和密码都要填');
    }
    const userId = await authenticate(
      findUser,
      body.username,
      body.password,
      options.passwordParams ?? DEFAULT_PARAMS,
    );
    // 用户不存在和密码错误给同一句话：不告诉对方是哪一项错了
    if (userId === null) throw unauthorized('用户名或密码错误');
    const session = await loginSessions.login(userId, cookie(request, SESSION_COOKIE));
    void reply.header('Set-Cookie', sessionCookie(session.id, ttlMs));
    return { userId };
  });

  app.post('/logout', async (request, reply) => {
    const id = cookie(request, SESSION_COOKIE);
    if (id !== undefined) await loginSessions.logout(id);
    return reply.header('Set-Cookie', clearSessionCookie()).code(204).send();
  });
  // endregion login

  // region oauth-start
  app.get('/oauth/start', async (request, reply) => {
    const { returnTo } = request.query as { returnTo?: string };
    const { url, pending } = oauth.start(returnTo);
    // 先清理：Map 按插入顺序遍历，最早的在前面。过期的删掉；到了上限，最早的也删掉
    for (const [id, flow] of flows) {
      if (flow.expiresAt > now().getTime() && flows.size < MAX_FLOWS) break;
      flows.delete(id);
    }
    const flowId = randomBytes(16).toString('base64url');
    flows.set(flowId, { ...pending, expiresAt: now().getTime() + 10 * 60 * 1000 });
    void reply.header(
      'Set-Cookie',
      `${FLOW_COOKIE}=${flowId}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    );
    return reply.redirect(url);
  });
  // endregion oauth-start

  // region oauth-callback
  app.get('/oauth/callback', async (request, reply) => {
    const flowId = cookie(request, FLOW_COOKIE);
    const flow = flowId === undefined ? undefined : flows.get(flowId);
    // 一个登录流程只能回调一次：取出来就删掉
    if (flowId !== undefined) flows.delete(flowId);
    const pending = flow !== undefined && flow.expiresAt > now().getTime() ? flow : undefined;
    let result: { subject: string; returnTo: string };
    try {
      result = await oauth.finish(request.query as Record<string, string | undefined>, pending);
    } catch (error) {
      throw new AppError('invalid_request', '第三方登录没有完成，请重新登录', 400, undefined, {
        cause: error,
      });
    }
    const user = await pool.query<{ id: string }>('SELECT id FROM users WHERE oauth_subject = $1', [
      result.subject,
    ]);
    const userId = user.rows[0]?.id;
    if (userId === undefined) throw unauthorized('这个第三方账号还没有绑定本站用户');
    const session = await loginSessions.login(userId, cookie(request, SESSION_COOKIE));
    void reply.header('Set-Cookie', [
      sessionCookie(session.id, ttlMs),
      `${FLOW_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    ]);
    return reply.redirect(result.returnTo);
  });
  // endregion oauth-callback

  // region api
  app.register(
    (api, _options, done) => {
      api.decorateRequest('userId', '');
      // 先看登录会话的 Cookie，再看 Authorization: Bearer 访问令牌，都没有就是 401
      api.addHook('onRequest', async (request) => {
        const sid = cookie(request, SESSION_COOKIE);
        const fromCookie = sid === undefined ? null : await loginSessions.resolve(sid);
        if (fromCookie !== null) {
          request.userId = fromCookie;
          return;
        }
        const bearer = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
        if (bearer === undefined) throw unauthorized('请先登录');
        try {
          const claims = verifyJwt(bearer, options.accessTokens.secret, {
            algorithms: ['HS256'],
            audience: options.accessTokens.audience,
            now: () => now().getTime(),
          });
          request.userId = claims.sub;
        } catch {
          throw unauthorized('访问令牌无效');
        }
      });
      api.get('/me', (request) => ({ userId: request.userId }));
      // endregion api
      // region owned-session
      api.get('/sessions/:id', async (request) => {
        const { id } = request.params as { id: string };
        const result = await pool.query<{ id: string; owner_id: string; title: string }>(
          'SELECT id, owner_id, title FROM sessions WHERE id = $1',
          [id],
        );
        const session = result.rows[0];
        // 不存在和属于别人返回同一个 404：不让对方知道这个编号存在（2.7 的做法）
        if (session === undefined || session.owner_id !== request.userId) throw notFound();
        return { id: session.id, ownerId: session.owner_id, title: session.title };
      });
      // endregion owned-session
      done();
    },
    { prefix: '/api' },
  );
  return app;
}
