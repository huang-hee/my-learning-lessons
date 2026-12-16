import type { Pool } from 'pg';
import type { Queue } from './queue.ts';

// region types
export interface NewSession {
  id: string;
  ownerId: string;
  title: string;
  createdAt: string;
}

export interface FirstMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface SessionDeps {
  pool: Pool;
  queue: Pick<Queue, 'enqueue'>;
}
// endregion types

// region create
/**
 * 新建会话、写入第一条消息，并入队一个「生成标题」任务。
 * 起始版本：三条写入各自提交。第 3 步改。
 */
export async function createSessionWithFirstMessage(
  deps: SessionDeps,
  session: NewSession,
  message: FirstMessage,
): Promise<void> {
  await deps.pool.query(
    'insert into sessions (id, owner_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4)',
    [session.id, session.ownerId, session.title, session.createdAt],
  );
  await deps.pool.query(
    'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)',
    [message.id, session.id, message.role, message.content, message.createdAt],
  );
  await deps.queue.enqueue({
    kind: 'generate_title',
    payload: {
      sessionId: session.id,
      userId: session.ownerId,
      idempotencyKey: `title:${session.id}`,
    },
  });
}
// endregion create
