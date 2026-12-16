import type { Pool } from 'pg';
import type { MessageV2, Part } from './parts.ts';

// 新版代码：第 ② 步之后上线，只认 parts，不再碰 content。第 ③ 步删掉 content 之后，只剩它在运行。

export async function addMessage(pool: Pool, message: MessageV2): Promise<void> {
  await pool.query(
    'insert into messages (id, session_id, role, parts, created_at) values ($1, $2, $3, $4, $5)',
    [message.id, message.sessionId, message.role, JSON.stringify(message.parts), message.createdAt],
  );
}

export async function listMessages(pool: Pool, sessionId: string): Promise<MessageV2[]> {
  const result = await pool.query<{
    id: string;
    session_id: string;
    role: 'user' | 'assistant';
    parts: Part[];
    created_at: Date;
  }>(
    'select id, session_id, role, parts, created_at from messages where session_id = $1 order by created_at, id',
    [sessionId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    parts: row.parts,
    createdAt: row.created_at.toISOString(),
  }));
}
