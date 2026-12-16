import type { Pool } from 'pg';
import { decodeCursor } from './cursor.ts';
import type { ChatMessage, ChatSession } from './domain.ts';
import type { SessionRepository } from './session-repository.ts';

// region summary
/** 会话列表的一项：会话本身，加上它的最后一条消息（没有消息时为 null） */
export interface SessionSummary {
  session: ChatSession;
  lastMessage: ChatMessage | null;
}

export interface PgSessionRepository extends SessionRepository {
  /** 按最近活跃从新到旧：有消息的看最后一条消息的时间，没有消息的看 updatedAt */
  listWithLastMessage(ownerId: string, limit: number): Promise<SessionSummary[]>;
}
// endregion summary

// region rows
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

function toSession(row: SessionRow): ChatSession {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at.toISOString(),
  };
}
// endregion rows

const SESSION_COLUMNS = 'id, owner_id, title, created_at, updated_at';
const MESSAGE_COLUMNS = 'id, session_id, role, content, created_at';

export function createPgSessionRepository(pool: Pool): PgSessionRepository {
  return {
    // region create-get
    async create(session) {
      await pool.query(`INSERT INTO sessions (${SESSION_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`, [
        session.id,
        session.ownerId,
        session.title,
        session.createdAt,
        session.updatedAt,
      ]);
    },

    async get(id) {
      const result = await pool.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = $1`,
        [id],
      );
      const row = result.rows[0];
      return row === undefined ? null : toSession(row);
    },
    // endregion create-get

    // region rename-messages
    async rename(id, title, updatedAt) {
      const result = await pool.query(
        'UPDATE sessions SET title = $2, updated_at = $3 WHERE id = $1',
        [id, title, updatedAt],
      );
      return result.rowCount === 1;
    },

    async addMessage(message) {
      // 会话不存在时，外键约束让这条 INSERT 失败（错误码 23503），错误原样抛给调用方
      await pool.query(`INSERT INTO messages (${MESSAGE_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`, [
        message.id,
        message.sessionId,
        message.role,
        message.content,
        message.createdAt,
      ]);
    },

    async listMessages(sessionId) {
      const result = await pool.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE session_id = $1 ORDER BY created_at, id`,
        [sessionId],
      );
      return result.rows.map(toMessage);
    },
    // endregion rename-messages

    // region list-by-owner
    async listByOwner(ownerId, { limit, before }) {
      const cursor = before === undefined ? null : decodeCursor(before);
      if (cursor === null) {
        const result = await pool.query<SessionRow>(
          `SELECT ${SESSION_COLUMNS} FROM sessions
           WHERE owner_id = $1
           ORDER BY updated_at DESC, id DESC
           LIMIT $2`,
          [ownerId, limit],
        );
        return result.rows.map(toSession);
      }
      // (updated_at, id) < (游标的时间, 游标的编号)：严格排在游标之后的行。id 列声明了 collate "C"，按字符编码比较
      const result = await pool.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM sessions
         WHERE owner_id = $1 AND (updated_at, id) < ($2, $3)
         ORDER BY updated_at DESC, id DESC
         LIMIT $4`,
        [ownerId, cursor.updatedAt, cursor.id, limit],
      );
      return result.rows.map(toSession);
    },
    // endregion list-by-owner

    listWithLastMessage() {
      return Promise.reject(new Error('还没实现：第 3 步'));
    },
  };
}
