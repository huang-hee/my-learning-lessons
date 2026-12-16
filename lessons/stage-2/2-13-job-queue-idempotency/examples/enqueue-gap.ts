// 入队和业务写入不在同一个事务里会出什么错：先写业务再入队、先入队再写业务，再对照同一个事务的写法。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createQueue } from '../solution/src/queue.ts';
import { createSessionWithFirstMessage } from '../solution/src/sessions.ts';
import { describeError, startExampleDb, type ExampleDb } from './support.ts';

const titleJob = (sessionId: string) => ({
  kind: 'generate_title',
  payload: { sessionId, userId: 'user_1', idempotencyKey: `title:${sessionId}` },
});

// region write-then-enqueue
/** 写法一：会话写完提交了，再入队 */
async function writeThenEnqueue(pool: Pool, sessionId: string, crash: boolean) {
  await pool.query("insert into sessions values ($1, 'user_1', '新会话', now(), now())", [
    sessionId,
  ]);
  if (crash) process.kill(process.pid, 'SIGKILL'); // 这一刻发版重启、机器被回收
  await createQueue({ pool }).enqueue(titleJob(sessionId));
}
// endregion write-then-enqueue

// region enqueue-then-write
/** 写法二：先入队，再写会话 */
async function enqueueThenWrite(pool: Pool, sessionId: string, title: string) {
  await createQueue({ pool }).enqueue(titleJob(sessionId));
  await pool.query("insert into sessions values ($1, 'user_1', $2, now(), now())", [
    sessionId,
    title,
  ]);
}
// endregion enqueue-then-write

async function counts(db: ExampleDb, sessionId: string) {
  const result = await db.pool.query<{ s: number; j: number }>(
    "select (select count(*)::int from sessions where id = $1) as s, (select count(*)::int from jobs where payload ->> 'sessionId' = $1) as j",
    [sessionId],
  );
  return `会话 ${result.rows[0]!.s} 个、生成标题的任务 ${result.rows[0]!.j} 个`;
}

if (process.argv[2] === 'child') {
  const pool = new Pool({ connectionString: process.argv[3] });
  await writeThenEnqueue(pool, 'ses_a', true);
} else {
  const db = await startExampleDb();
  console.log('第一幕：会话先提交，再入队；两步之间进程被杀');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'child', db.url], {
    stdio: 'inherit',
  });
  await once(child, 'exit');
  console.log(`   ${await counts(db, 'ses_a')}：这个会话永远不会有标题`);

  console.log('第二幕：先入队，再写会话；写会话失败（标题是空的，违反约束）');
  await enqueueThenWrite(db.pool, 'ses_b', '  ').catch((error: unknown) =>
    console.log(`   出错：${describeError(error)}`),
  );
  console.log(`   ${await counts(db, 'ses_b')}：消费者会去处理一个不存在的会话`);

  console.log('第三幕：三件事在同一个事务里（参考答案的 createSessionWithFirstMessage）');
  const deps = { pool: db.pool, queue: createQueue({ pool: db.pool }) };
  const message = {
    id: 'msg_c',
    role: 'robot' as 'user',
    content: '你好',
    createdAt: new Date().toISOString(),
  };
  const session = {
    id: 'ses_c',
    ownerId: 'user_1',
    title: '新会话',
    createdAt: new Date().toISOString(),
  };
  await createSessionWithFirstMessage(deps, session, message).catch((error: unknown) =>
    console.log(`   消息写入失败：${describeError(error)}`),
  );
  console.log(`   ${await counts(db, 'ses_c')}`);
  await createSessionWithFirstMessage(deps, session, { ...message, role: 'user' });
  console.log(`   改好再来一次：${await counts(db, 'ses_c')}`);
  await db.close();
}
