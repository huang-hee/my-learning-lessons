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

// region list-with-last-message-sql
/**
 * 每个会话带上最后一条消息，按最近活跃排序，一条 SQL 完成。
 * LEFT JOIN LATERAL：对 sessions 的每一行执行一次子查询，子查询里能引用这一行的 s.id；
 * 没有消息的会话也保留，m 的各列为 NULL。
 */
const LIST_WITH_LAST_MESSAGE = `
  SELECT s.id, s.owner_id, s.title, s.created_at, s.updated_at,
         m.id AS m_id, m.role AS m_role, m.content AS m_content, m.created_at AS m_created_at
  FROM sessions s
  LEFT JOIN LATERAL (
    SELECT id, role, content, created_at
    FROM messages
    WHERE session_id = s.id
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  ) m ON true
  WHERE s.owner_id = $1
  ORDER BY coalesce(m.created_at, s.updated_at) DESC, s.id DESC
  LIMIT $2`;

/** 会话的列，加上最后一条消息的列：没有消息时这四列一起为 NULL */
type SummaryRow = SessionRow &
  (
    | { m_id: string; m_role: 'user' | 'assistant'; m_content: string; m_created_at: Date }
    | { m_id: null; m_role: null; m_content: null; m_created_at: null }
  );
// endregion list-with-last-message-sql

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

    // region list-with-last-message
    async listWithLastMessage(ownerId, limit) {
      const result = await pool.query<SummaryRow>(LIST_WITH_LAST_MESSAGE, [ownerId, limit]);
      return result.rows.map((row) => ({
        session: toSession(row),
        lastMessage:
          row.m_id === null
            ? null
            : toMessage({
                id: row.m_id,
                session_id: row.id,
                role: row.m_role,
                content: row.m_content,
                created_at: row.m_created_at,
              }),
      }));
    },
    // endregion list-with-last-message
  };
}
