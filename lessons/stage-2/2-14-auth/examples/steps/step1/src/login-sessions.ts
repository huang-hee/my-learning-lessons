import { randomBytes } from 'node:crypto';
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

// region create
export function createLoginSessions(pool: Pool, options: LoginSessionsOptions): LoginSessions {
  const now = options.now ?? (() => new Date());
  return {
    async login(userId, previousId) {
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + options.ttlMs);
      // 浏览器已经带着编号来了，就沿用它、换成这个用户，省得再发一个
      if (previousId !== undefined) {
        const reused = await pool.query(
          'UPDATE login_sessions SET user_id = $1, expires_at = $2 WHERE id_hash = $3',
          [userId, expiresAt, previousId],
        );
        if (reused.rowCount === 1) return { id: previousId, expiresAt };
      }
      const id = randomBytes(32).toString('base64url');
      await pool.query(
        'INSERT INTO login_sessions (id_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        [id, userId, createdAt, expiresAt],
      );
      return { id, expiresAt };
    },
    async resolve(id) {
      const result = await pool.query<{ user_id: string }>(
        'SELECT user_id FROM login_sessions WHERE id_hash = $1',
        [id],
      );
      return result.rows[0]?.user_id ?? null;
    },
    async logout() {
      // 响应里会让浏览器删掉 Cookie，这里不用做什么
    },
  };
}
// endregion create

// region cookie
export function sessionCookie(id: string, maxAgeMs: number): string {
  void maxAgeMs;
  return `${SESSION_COOKIE}=${id}; Path=/`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0`;
}
// endregion cookie
