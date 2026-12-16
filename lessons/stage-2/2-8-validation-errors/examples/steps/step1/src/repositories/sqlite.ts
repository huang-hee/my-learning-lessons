// 来自 2.7 的参考答案，原样带过来。
/* eslint-disable @typescript-eslint/require-await -- 接口按 Promise 定义，换成真正异步的数据库时调用方不用改；这个实现没有要等的事 */
// region schema
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decodeCursor } from '../cursor.ts';
import type { ChatMessage, ChatSession } from '../domain.ts';
import type { SessionRepository } from '../session-repository.ts';

// 时间存成 ISO 8601 文本：格式固定、都是 UTC，按字符串比较就是按时间先后
const SCHEMA = `
  create table if not exists sessions (
    id         text primary key,
    owner_id   text not null,
    title      text not null check (length(trim(title)) between 1 and 60),
    created_at text not null,
    updated_at text not null
  );
  create table if not exists messages (
    id         text primary key,
    session_id text not null references sessions (id) on delete cascade,
    role       text not null check (role in ('user', 'assistant')),
    content    text not null,
    created_at text not null
  );
  create index if not exists sessions_owner_updated on sessions (owner_id, updated_at, id);
  create index if not exists messages_session_created on messages (session_id, created_at, id);
`;
// endregion schema

// region open
/** 比 SessionRepository 多一个 close：只有组装根知道它是 SQLite，也只有组装根负责关掉它 */
export interface SqliteSessionRepository extends SessionRepository {
  close(): void;
}

export function createSqliteSessionRepository(path: string): SqliteSessionRepository {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  // node:sqlite 默认打开外键检查：给不存在的会话加消息会被数据库拒绝
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  const insertSession = db.prepare(
    'insert into sessions (id, owner_id, title, created_at, updated_at) values (?, ?, ?, ?, ?)',
  );
  const selectSession = db.prepare('select * from sessions where id = ?');
  const selectFirstPage = db.prepare(
    'select * from sessions where owner_id = ? order by updated_at desc, id desc limit ?',
  );
  // (updated_at, id) < (?, ?)：先比时间，时间相同再比 id，正好是「排在游标之后」
  const selectNextPage = db.prepare(
    `select * from sessions where owner_id = ? and (updated_at, id) < (?, ?)
     order by updated_at desc, id desc limit ?`,
  );
  const updateTitle = db.prepare('update sessions set title = ?, updated_at = ? where id = ?');
  const insertMessage = db.prepare(
    'insert into messages (id, session_id, role, content, created_at) values (?, ?, ?, ?, ?)',
  );
  const selectMessages = db.prepare(
    'select * from messages where session_id = ? order by created_at, id',
  );
  // endregion open

  // region methods
  return {
    async create(session) {
      insertSession.run(
        session.id,
        session.ownerId,
        session.title,
        session.createdAt,
        session.updatedAt,
      );
    },

    async get(id) {
      const row = selectSession.get(id);
      return row === undefined ? null : toSession(row);
    },

    async listByOwner(ownerId, { limit, before }) {
      const cursor = before === undefined ? null : decodeCursor(before);
      const rows =
        cursor === null
          ? selectFirstPage.all(ownerId, limit)
          : selectNextPage.all(ownerId, cursor.updatedAt, cursor.id, limit);
      return rows.map(toSession);
    },

    // endregion methods

    // region methods-write
    async rename(id, title, updatedAt) {
      return updateTitle.run(title, updatedAt, id).changes > 0;
    },

    async addMessage(message) {
      insertMessage.run(
        message.id,
        message.sessionId,
        message.role,
        message.content,
        message.createdAt,
      );
    },

    async listMessages(sessionId) {
      return selectMessages.all(sessionId).map(toMessage);
    },

    close() {
      db.close();
    },
  };
}
// endregion methods-write

// region rows
type Row = Record<string, unknown>;

function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new Error(`${column} 列不是文本：${String(value)}`);
  return value;
}

function toSession(row: Row): ChatSession {
  return {
    id: text(row, 'id'),
    ownerId: text(row, 'owner_id'),
    title: text(row, 'title'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
  };
}

function toMessage(row: Row): ChatMessage {
  const role = text(row, 'role');
  if (role !== 'user' && role !== 'assistant') throw new Error(`role 列的值不对：${role}`);
  return {
    id: text(row, 'id'),
    sessionId: text(row, 'session_id'),
    role,
    content: text(row, 'content'),
    createdAt: text(row, 'created_at'),
  };
}
// endregion rows
