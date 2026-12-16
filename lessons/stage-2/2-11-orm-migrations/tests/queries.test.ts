import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { recordQueries, SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as DbModule from '../solution/src/db.ts';
import type * as QueriesModule from '../solution/src/queries.ts';
import type { SessionWithMessages } from '../solution/src/queries.ts';
import {
  call,
  check,
  lessonDir,
  startDatabases,
  targetFile,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { createDb } = (await import(targetFile('src/db.ts'))) as typeof DbModule;
const { listSessionsWithMessages } = (await import(
  targetFile('src/queries.ts')
)) as typeof QueriesModule;

let databases: Databases;
let db: TestDatabase;
beforeAll(async () => {
  databases = await startDatabases();
  db = await databases.fresh();
  // 建表用课程给出的 0001_init，和学习者的迁移无关
  await db.pool.query(
    await readFile(join(lessonDir, 'solution', 'migrations', '0001_init.up.sql'), 'utf8'),
  );
  await seed(db.pool);
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

/** user_1 有 6 个会话：消息 0～3 条，有两个会话的 updated_at 相同，有两条消息的 created_at 相同；user_2 的不该出现 */
async function seed(pool: Pool): Promise<void> {
  const sessions: [string, string, string][] = [
    ['ses_a', 'user_1', '2026-01-05T08:00:00.000Z'],
    ['ses_b', 'user_1', '2026-01-07T08:00:00.000Z'],
    ['ses_c', 'user_1', '2026-01-07T08:00:00.000Z'],
    ['ses_d', 'user_1', '2026-01-02T08:00:00.123Z'],
    ['ses_e', 'user_1', '2026-01-01T08:00:00.000Z'],
    ['ses_f', 'user_1', '2026-01-03T08:00:00.000Z'],
    ['ses_x', 'user_2', '2026-01-09T08:00:00.000Z'],
  ];
  for (const [id, owner, updatedAt] of sessions) {
    await pool.query('insert into sessions values ($1, $2, $3, $4, $4)', [
      id,
      owner,
      `标题 ${id}`,
      updatedAt,
    ]);
  }
  const messages: [string, string, string, string][] = [
    ['msg_02', 'ses_a', 'user', '2026-01-04T00:00:01.500Z'],
    ['msg_03', 'ses_a', 'user', '2026-01-04T00:00:00.000Z'],
    ['msg_01', 'ses_a', 'assistant', '2026-01-04T00:00:01.500Z'],
    ['msg_10', 'ses_b', 'user', '2026-01-06T00:00:00.000Z'],
    ['msg_20', 'ses_c', 'user', '2026-01-06T00:00:00.000Z'],
    ['msg_21', 'ses_c', 'assistant', '2026-01-06T00:00:02.000Z'],
    ['msg_40', 'ses_f', 'user', '2026-01-02T00:00:00.000Z'],
    ['msg_90', 'ses_x', 'user', '2026-01-08T00:00:00.000Z'],
  ];
  for (const [id, sessionId, role, createdAt] of messages) {
    await pool.query('insert into messages values ($1, $2, $3, $4, $5)', [
      id,
      sessionId,
      role,
      `内容 ${id}`,
      createdAt,
    ]);
  }
}

/** 期望结果：判题自己用 SQL 查出来 */
async function expected(pool: Pool): Promise<SessionWithMessages[]> {
  const sessions = await pool.query<{ id: string; title: string; updated_at: Date }>(
    "select id, title, updated_at from sessions where owner_id = 'user_1' order by updated_at desc, id desc",
  );
  const messages = await pool.query<{
    id: string;
    session_id: string;
    role: 'user' | 'assistant';
    content: string;
    created_at: Date;
  }>('select * from messages order by created_at, id');
  return sessions.rows.map((s) => ({
    id: s.id,
    title: s.title,
    updatedAt: s.updated_at.toISOString(),
    messages: messages.rows
      .filter((m) => m.session_id === s.id)
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.created_at.toISOString(),
      })),
  }));
}

/** 只看判题关心的字段，按固定顺序写出来，多出来的字段不影响 */
function summarize(list: SessionWithMessages[]): string {
  return list
    .map(
      (s) =>
        `${s.id}「${s.title}」${s.updatedAt}：[${(s.messages ?? [])
          .map((m) => `${m.id} ${m.role} ${m.content} ${m.createdAt}`)
          .join('，')}]`,
    )
    .join('\n');
}

test('会话列表结果正确：只有这个用户的会话，会话和消息的顺序、字段、时间格式都对', async () => {
  const actual = await call("listSessionsWithMessages(db, 'user_1')", () =>
    listSessionsWithMessages(createDb(db.pool), 'user_1'),
  );
  const want = summarize(await expected(db.pool));
  check(
    summarize(actual) === want,
    '会话按 updatedAt 从新到旧、相同时按 id 从大到小；每个会话的消息按 createdAt 从旧到新、相同时按 id 从小到大；时间用 toISOString() 的格式',
    `\n${want}`,
    `\n${summarize(actual)}`,
  );
});

test('会话列表最多发 2 条 SQL，不随会话个数增加（不是 N+1）', async () => {
  const recorder = recordQueries(db.pool);
  try {
    await call("listSessionsWithMessages(db, 'user_1')", () =>
      listSessionsWithMessages(createDb(db.pool), 'user_1'),
    );
    const count = recorder.count();
    check(
      count <= 2,
      'user_1 有 6 个会话。先查会话、再在循环里给每个会话查一次消息，就是 1 + 6 条（N+1）。用关系查询（with）一次查出，或者先查会话、再用 inArray 一次查出全部消息',
      '不超过 2 条 SQL',
      `发了 ${count} 条 SQL`,
    );
  } finally {
    recorder.stop();
  }
});
