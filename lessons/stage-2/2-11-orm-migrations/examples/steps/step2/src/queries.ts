import { asc, desc, eq } from 'drizzle-orm';
import type { Db } from './db.ts';
import { messages, sessions } from './schema.ts';

// region types
export interface SessionWithMessages {
  id: string;
  title: string;
  updatedAt: string;
  messages: { id: string; role: 'user' | 'assistant'; content: string; createdAt: string }[];
}
// endregion types

// region list
/**
 * 某个用户的全部会话，每个会话带上它的全部消息。
 * 会话按 updatedAt 从新到旧、相同时按 id 从大到小；消息按 createdAt 从旧到新、相同时按 id 从小到大。
 */
export async function listSessionsWithMessages(
  db: Db,
  ownerId: string,
): Promise<SessionWithMessages[]> {
  // 关系查询：Drizzle 把会话和每个会话的消息拼成一条 SQL（LEFT JOIN LATERAL 加 json_agg）
  const rows = await db.query.sessions.findMany({
    where: eq(sessions.ownerId, ownerId),
    orderBy: [desc(sessions.updatedAt), desc(sessions.id)],
    with: { messages: { orderBy: [asc(messages.createdAt), asc(messages.id)] } },
  });
  return rows.map((session) => ({
    id: session.id,
    title: session.title,
    updatedAt: session.updatedAt.toISOString(),
    messages: session.messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt.toISOString(),
    })),
  }));
}
// endregion list
