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
 * 起始版本：先查会话，再在循环里给每个会话查一次消息。第 1 步改。
 */
export async function listSessionsWithMessages(
  db: Db,
  ownerId: string,
): Promise<SessionWithMessages[]> {
  const rows = await db
    .select()
    .from(sessions)
    .where(eq(sessions.ownerId, ownerId))
    .orderBy(desc(sessions.updatedAt), desc(sessions.id));
  const result: SessionWithMessages[] = [];
  for (const session of rows) {
    const items = await db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, session.id))
      .orderBy(asc(messages.createdAt), asc(messages.id));
    result.push({
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt.toISOString(),
      messages: items.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
      })),
    });
  }
  return result;
}
// endregion list
