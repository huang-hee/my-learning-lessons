import type { Pool } from 'pg';

// 旧版代码：消息内容是一段文字，存在 content 列。第 ① 步之后它还在线上运行，第 ② 步之前全部下线。

export interface MessageV1 {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export async function addMessage(pool: Pool, message: MessageV1): Promise<void> {
  await pool.query(
    'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)',
    [message.id, message.sessionId, message.role, message.content, message.createdAt],
  );
}

export async function listMessages(pool: Pool, sessionId: string): Promise<MessageV1[]> {
  const result = await pool.query<{
    id: string;
    session_id: string;
    role: 'user' | 'assistant';
    content: string;
    created_at: Date;
  }>(
    'select id, session_id, role, content, created_at from messages where session_id = $1 order by created_at, id',
    [sessionId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at.toISOString(),
  }));
}
