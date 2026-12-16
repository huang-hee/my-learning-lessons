import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

// region api
export const SESSION_COOKIE = 'sid';

export interface LoginSessionsOptions {
  /** 登录会话多久后失效（毫秒），从登录那一刻算起 */
  ttlMs: number;
  /** 当前时间，默认 new Date()；判题和示例传入假时钟 */
  now?: () => Date;
}

export interface LoginSessions {
  /** 登录：发一个新编号。previousId 是浏览器带来的旧编号（可能是别人塞给它的），一律作废 */
  login(userId: string, previousId?: string): Promise<{ id: string; expiresAt: Date }>;
  /** 编号对应的用户编号；编号不存在、已退出或已过期返回 null */
  resolve(id: string): Promise<string | null>;
  /** 退出：服务端立即作废这个编号 */
  logout(id: string): Promise<void>;
}
// endregion api

// region digest
/** 编号本身有 256 位随机性，猜不出来，用一次普通的 SHA-256 存就够了，不需要密码那样的慢哈希 */
function digest(id: string): string {
  return createHash('sha256').update(id).digest('hex');
}
// endregion digest

// region create
export function createLoginSessions(pool: Pool, options: LoginSessionsOptions): LoginSessions {
  const now = options.now ?? (() => new Date());
  return {
    async login(userId, previousId) {
      if (previousId !== undefined) {
        await pool.query('DELETE FROM login_sessions WHERE id_hash = $1', [digest(previousId)]);
      }
      const id = randomBytes(32).toString('base64url');
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + options.ttlMs);
      await pool.query(
        'INSERT INTO login_sessions (id_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        [digest(id), userId, createdAt, expiresAt],
      );
      return { id, expiresAt };
    },
    async resolve(id) {
      const result = await pool.query<{ user_id: string }>(
        'SELECT user_id FROM login_sessions WHERE id_hash = $1 AND expires_at > $2',
        [digest(id), now()],
      );
      return result.rows[0]?.user_id ?? null;
    },
    async logout(id) {
      await pool.query('DELETE FROM login_sessions WHERE id_hash = $1', [digest(id)]);
    },
  };
}
// endregion create

// region cookie
/**
 * HttpOnly：页面上的脚本读不到；Secure：只走 HTTPS（localhost 例外）；
 * SameSite=Lax：别的网站发起的 POST 不带它；Path=/：整个站点都带；Max-Age：和登录会话一起到期
 */
export function sessionCookie(id: string, maxAgeMs: number): string {
  const maxAge = Math.floor(maxAgeMs / 1000);
  return `${SESSION_COOKIE}=${id}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** 退出时让浏览器删掉 Cookie：同名、同 Path，Max-Age=0 */
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}
// endregion cookie
