/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码已经写好了 toMessage 和 MESSAGE_COLUMNS，第 2 步会用到 */
import type { Pool } from 'pg';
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

    rename() {
      return Promise.reject(new Error('还没实现：第 2 步'));
    },

    addMessage() {
      return Promise.reject(new Error('还没实现：第 2 步'));
    },

    listMessages() {
      return Promise.reject(new Error('还没实现：第 2 步'));
    },

    listByOwner() {
      return Promise.reject(new Error('还没实现：第 2 步'));
    },

    listWithLastMessage() {
      return Promise.reject(new Error('还没实现：第 3 步'));
    },
  };
}
