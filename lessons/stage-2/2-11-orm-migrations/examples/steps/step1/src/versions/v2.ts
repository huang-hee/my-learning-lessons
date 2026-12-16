import type { Pool } from 'pg';
import { textOf, type MessageV2, type Part } from './parts.ts';

// 过渡版代码：第 ① 步之后上线。写的时候 parts 和 content 两列都写，旧版代码读得到它写的消息；
// 读的时候优先读 parts，旧版写的行 parts 为空，退回去把 content 当成一段文字。

export async function addMessage(pool: Pool, message: MessageV2): Promise<void> {
  await pool.query(
    'insert into messages (id, session_id, role, content, parts, created_at) values ($1, $2, $3, $4, $5, $6)',
    [
      message.id,
      message.sessionId,
      message.role,
      textOf(message.parts),
      JSON.stringify(message.parts),
      message.createdAt,
    ],
  );
}

export async function listMessages(pool: Pool, sessionId: string): Promise<MessageV2[]> {
  const result = await pool.query<{
    id: string;
    session_id: string;
    role: 'user' | 'assistant';
    content: string | null;
    parts: Part[] | null;
    created_at: Date;
  }>(
    'select id, session_id, role, content, parts, created_at from messages where session_id = $1 order by created_at, id',
    [sessionId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    parts: row.parts ?? [{ type: 'text', text: row.content ?? '' }],
    createdAt: row.created_at.toISOString(),
  }));
}
