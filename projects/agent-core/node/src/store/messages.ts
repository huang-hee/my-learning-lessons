import type { Database } from '../db/database.ts';
import { nullableText, text, type Row } from '../db/rows.ts';

export type MessageRole = 'user' | 'assistant' | 'tool';

export interface Message {
  id: string;
  sessionId: string;
  runId: string;
  role: MessageRole;
  content: string;
  toolCallId: string | null;
  toolName: string | null;
  createdAt: string;
}

export type NewMessage = Omit<Message, 'toolCallId' | 'toolName'> & {
  toolCallId?: string;
  toolName?: string;
};

// region 会话消息
/** position 取会话内当前最大值加一，消息按写入顺序排列。 */
export function insertMessage(db: Database, message: NewMessage): void {
  db.prepare(
    `INSERT INTO messages (id, session_id, run_id, position, role, content, tool_call_id, tool_name, created_at)
     VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM messages WHERE session_id = ?), ?, ?, ?, ?, ?)`,
  ).run(
    message.id,
    message.sessionId,
    message.runId,
    message.sessionId,
    message.role,
    message.content,
    message.toolCallId ?? null,
    message.toolName ?? null,
    message.createdAt,
  );
}

export function listMessages(db: Database, sessionId: string): Message[] {
  return db
    .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY position')
    .all(sessionId)
    .map(toMessage);
}
// endregion 会话消息

function toMessage(row: Row): Message {
  return {
    id: text(row, 'id'),
    sessionId: text(row, 'session_id'),
    runId: text(row, 'run_id'),
    role: text(row, 'role') as MessageRole,
    content: text(row, 'content'),
    toolCallId: nullableText(row, 'tool_call_id'),
    toolName: nullableText(row, 'tool_name'),
    createdAt: text(row, 'created_at'),
  };
}
