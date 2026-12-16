// PostgreSQL 版的存储。会话和消息的读写出自 2.9 的 pg-session-repository.ts，
// withTransaction 出自 2.10（去掉了重试和嵌套），额度的原子扣减出自 2.10 的 quota.ts。
import type { Pool, PoolClient } from 'pg';
import { decodeCursor } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import type { Store, StoreTx } from './store.ts';

/** 查询结果的一行：列名是数据库里的蛇形命名，timestamptz 被 pg 转成了 Date */
interface SessionRow {
  id: string;
  owner_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: Date;
}

// region to-iso
/** 数据库给的 Date 转成接口约定的格式：UTC、毫秒、结尾带 Z */
function toIso(value: Date): string {
  return value.toISOString();
}
// endregion to-iso

function toSession(row: SessionRow): ChatSession {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    createdAt: toIso(row.created_at),
  };
}

const SESSION_COLUMNS = 'id, owner_id, title, created_at, updated_at';
const MESSAGE_COLUMNS = 'id, session_id, role, content, created_at';

/** 读写都发给 db：传连接池就是每条语句各自提交，传事务里的那条连接就是同一个事务 */
function createPgTx(db: Pool | PoolClient): StoreTx {
  return {
    async create(session) {
      await db.query(`INSERT INTO sessions (${SESSION_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`, [
        session.id,
        session.ownerId,
        session.title,
        session.createdAt,
        session.updatedAt,
      ]);
    },

    async get(id) {
      const result = await db.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = $1`,
        [id],
      );
      const row = result.rows[0];
      return row === undefined ? null : toSession(row);
    },

    async listByOwner(ownerId, { limit, before }) {
      const cursor = before === undefined ? null : decodeCursor(before);
      // (updated_at, id) < (游标的时间, 游标的编号)：严格排在游标之后的行
      const result = await db.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM sessions
         WHERE owner_id = $1 AND ($2::timestamptz IS NULL OR (updated_at, id) < ($2, $3))
         ORDER BY updated_at DESC, id DESC
         LIMIT $4`,
        [ownerId, cursor?.updatedAt ?? null, cursor?.id ?? null, limit],
      );
      return result.rows.map(toSession);
    },

    async rename(id, title, updatedAt) {
      const result = await db.query(
        'UPDATE sessions SET title = $2, updated_at = $3 WHERE id = $1',
        [id, title, updatedAt],
      );
      return result.rowCount === 1;
    },

    async addMessage(message) {
      await db.query(`INSERT INTO messages (${MESSAGE_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`, [
        message.id,
        message.sessionId,
        message.role,
        message.content,
        message.createdAt,
      ]);
    },

    async listMessages(sessionId) {
      const result = await db.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE session_id = $1 ORDER BY created_at, id`,
        [sessionId],
      );
      return result.rows.map(toMessage);
    },

    async consumeQuota(userId, initial) {
      await db.query(
        'INSERT INTO quotas (user_id, remaining) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING',
        [userId, initial],
      );
      // 原子更新：检查和扣减在同一条语句里，并发时不会扣成负数（2.10）
      const result = await db.query(
        'UPDATE quotas SET remaining = remaining - 1 WHERE user_id = $1 AND remaining > 0',
        [userId],
      );
      return result.rowCount === 1;
    },

    async claimIdempotencyKey(ownerId, key, messageId) {
      // 同一个键的另一个请求正在事务里时，这条 INSERT 会等它提交，然后按冲突处理
      const claimed = await db.query(
        `INSERT INTO idempotency_keys (owner_id, key, message_id) VALUES ($1, $2, $3)
         ON CONFLICT (owner_id, key) DO NOTHING`,
        [ownerId, key, messageId],
      );
      if (claimed.rowCount === 1) return null;
      const result = await db.query<MessageRow>(
        `SELECT m.id, m.session_id, m.role, m.content, m.created_at
         FROM idempotency_keys k JOIN messages m ON m.id = k.message_id
         WHERE k.owner_id = $1 AND k.key = $2`,
        [ownerId, key],
      );
      // 键和消息在同一个事务里写下，键在，消息就在
      return toMessage(result.rows[0]!);
    },
  };
}

// region transaction
/** 借一条连接开事务：work 成功就提交，抛错就回滚；连接一定还回池里 */
async function withTransaction<T>(pool: Pool, work: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // 回滚失败说明连接已经坏了，不能再借给别人
    await client.query('ROLLBACK').catch(() => (broken = true));
    throw error;
  } finally {
    client.release(broken);
  }
}

export function createPgStore(pool: Pool): Store {
  return {
    ...createPgTx(pool),
    // 事务里的每一条语句都要发给 tx 这条连接：发给 pool 会借到别的连接，各自提交，回滚管不到
    transaction: (work) => withTransaction(pool, (tx) => work(createPgTx(tx))),
  };
}
// endregion transaction
