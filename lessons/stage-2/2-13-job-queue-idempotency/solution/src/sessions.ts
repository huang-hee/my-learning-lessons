import type { Pool } from 'pg';
import type { Queue } from './queue.ts';
import { withTransaction } from './with-transaction.ts';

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
 * 新建会话、写入第一条消息，并入队一个「生成标题」任务。三件事在同一个事务里：
 * 任何一步失败，三样都不留下；成功时三样都在，不会出现「会话有了、任务丢了」。
 */
export async function createSessionWithFirstMessage(
  deps: SessionDeps,
  session: NewSession,
  message: FirstMessage,
): Promise<void> {
  await withTransaction(deps.pool, async (tx) => {
    await tx.query(
      'insert into sessions (id, owner_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4)',
      [session.id, session.ownerId, session.title, session.createdAt],
    );
    await tx.query(
      'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)',
      [message.id, session.id, message.role, message.content, message.createdAt],
    );
    // 第二个参数传事务里的 tx：任务和上面两行一起提交。不传就用连接池另开一条连接，各提交各的
    await deps.queue.enqueue(
      {
        kind: 'generate_title',
        payload: {
          sessionId: session.id,
          userId: session.ownerId,
          idempotencyKey: `title:${session.id}`,
        },
      },
      tx,
    );
  });
}
// endregion create
