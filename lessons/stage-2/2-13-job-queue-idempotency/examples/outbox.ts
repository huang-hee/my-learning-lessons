// 消息要发到数据库之外（另一个服务、外部的消息队列）时，事务和「发出去」之间有一道缝。发件箱把它补上。
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../solution/src/with-transaction.ts';
import { describeError, startExampleDb } from './support.ts';

/** 假的外部消息服务：能收消息，也能被设成「连不上」 */
class Broker {
  down = false;
  readonly received: { eventId: string; sessionId: string }[] = [];
  publish(event: { eventId: string; sessionId: string }): Promise<void> {
    if (this.down) return Promise.reject(new Error('消息服务连不上'));
    this.received.push(event);
    return Promise.resolve();
  }
}

const db = await startExampleDb();
const broker = new Broker();
const insertSession = (pool: Pool | PoolClient, id: string, title = '新会话') =>
  pool.query("insert into sessions values ($1, 'user_1', $2, now(), now())", [id, title]);
const show = async (id: string) => {
  const rows = await db.pool.query('select 1 from sessions where id = $1', [id]);
  const sent = broker.received.filter((event) => event.sessionId === id).length;
  return `库里有 ${rows.rowCount} 个会话，消息服务收到 ${sent} 条`;
};

console.log('第一幕：先提交，再发消息；消息服务连不上');
broker.down = true;
await insertSession(db.pool, 'ses_a');
await broker
  .publish({ eventId: randomUUID(), sessionId: 'ses_a' })
  .catch((error: unknown) => console.log(`   ${describeError(error)}`));
broker.down = false;
console.log(`   ${await show('ses_a')}：消息丢了`);

console.log('第二幕：先发消息，再提交；提交失败');
await broker.publish({ eventId: randomUUID(), sessionId: 'ses_b' });
await insertSession(db.pool, 'ses_b', ' ').catch((error: unknown) =>
  console.log(`   ${describeError(error)}`),
);
console.log(`   ${await show('ses_b')}：发出去了一条不存在的会话的消息`);

console.log('第三幕：发件箱');
await db.pool.query(
  'create table outbox (id bigint generated always as identity primary key, event_id text not null unique, session_id text not null, sent_at timestamptz)',
);
// region outbox-write
// 业务写入和「要发的消息」写进同一个事务：要么都有，要么都没有
await withTransaction(db.pool, async (tx) => {
  await insertSession(tx, 'ses_c');
  await tx.query('insert into outbox (event_id, session_id) values ($1, $2)', [
    randomUUID(),
    'ses_c',
  ]);
});
// endregion outbox-write

// region relay
/** 转发器：把没发出去的消息发出去，发完再标记。crashAfterPublish 模拟发完、标记之前进程崩溃 */
async function relay(crashAfterPublish: boolean) {
  await withTransaction(db.pool, async (tx) => {
    const pending = await tx.query<{ id: string; event_id: string; session_id: string }>(
      'select id, event_id, session_id from outbox where sent_at is null order by id limit 10 for update skip locked',
    );
    for (const row of pending.rows) {
      await broker.publish({ eventId: row.event_id, sessionId: row.session_id });
      if (crashAfterPublish) throw new Error('转发器在标记之前崩溃');
      await tx.query('update outbox set sent_at = now() where id = $1', [row.id]);
    }
  });
}
// endregion relay
broker.down = true;
await relay(false).catch((error: unknown) =>
  console.log(`   转发：${describeError(error)}，下次再试`),
);
broker.down = false;
await relay(true).catch((error: unknown) => console.log(`   转发：${describeError(error)}`));
await relay(false);
console.log(`   ${await show('ses_c')}：没丢，但重复了一次`);

// region dedupe
// 收消息的一方按 eventId 去重：重复收到的同一条只处理一次
const handled = new Set<string>();
for (const event of broker.received.filter((e) => e.sessionId === 'ses_c')) {
  console.log(
    `   收到 ${event.eventId.slice(0, 8)}…：${handled.has(event.eventId) ? '处理过，跳过' : '处理'}`,
  );
  handled.add(event.eventId);
}
// endregion dedupe
await db.close();
