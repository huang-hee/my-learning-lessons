import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { recordQueries, SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type * as DbModule from '../solution/src/db.ts';
import type * as RepositoryModule from '../solution/src/pg-session-repository.ts';
import { describeSessionRepository } from './session-repository.contract.ts';
import {
  call,
  check,
  describeError,
  startDatabases,
  targetFile,
  within,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { createPgSessionRepository } = (await import(
  targetFile('src/pg-session-repository.ts')
)) as typeof RepositoryModule;
const { withClient } = (await import(targetFile('src/db.ts'))) as typeof DbModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

/** 每条要求一个新库，用完删掉 */
async function withDatabase(run: (db: TestDatabase) => Promise<void>, max?: number): Promise<void> {
  const db = await databases.fresh(max === undefined ? {} : { max });
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

const time = (minutes: number) =>
  new Date(Date.UTC(2030, 0, 2, 3, 0) + minutes * 60_000).toISOString();

async function insertSession(pool: Pool, id: string, ownerId: string, updatedMinutes = 0) {
  await pool.query(
    'insert into sessions (id, owner_id, title, created_at, updated_at) values ($1, $2, $3, $4, $5)',
    [id, ownerId, `会话 ${id}`, time(0), time(updatedMinutes)],
  );
}

/** 直接执行一条 SQL，返回数据库报的错误码；成功返回 null */
async function sqlError(pool: Pool, sql: string, values: unknown[]): Promise<string | null> {
  try {
    await pool.query(sql, values);
    return null;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : describeError(error);
  }
}

// 约定测试共用一个库：它的每项检查用随机编号，不假设库是空的
let contractDb: TestDatabase | undefined;
describeSessionRepository(
  'PostgreSQL 版仓储通过 2.7 的全部约定检查',
  async () => {
    contractDb ??= await databases.fresh();
    return createPgSessionRepository(contractDb.pool);
  },
  { timeoutMs: 60_000 },
);

test('数据库拒绝空白标题、超过 60 个字符的标题和不认识的角色', async () => {
  await withDatabase(async ({ pool }) => {
    const insert =
      'insert into sessions (id, owner_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4)';
    const cases: { label: string; title: string; reject: boolean }[] = [
      { label: '只有空格的标题「   」', title: '   ', reject: true },
      { label: '空字符串标题', title: '', reject: true },
      { label: '61 个字的标题', title: '长'.repeat(61), reject: true },
      { label: '首尾带空格、中间 60 个字的标题', title: ` ${'长'.repeat(60)} `, reject: false },
      { label: '1 个字的标题', title: '好', reject: false },
    ];
    for (const [index, item] of cases.entries()) {
      const code = await sqlError(pool, insert, [`ses_t${index}`, 'user_1', item.title, time(0)]);
      if (item.reject) {
        check(
          code === '23514',
          `直接用 SQL 插入${item.label}的会话，数据库应当用检查约束拒绝它（标题去掉首尾空白后 1～60 个字符）`,
          '报错，错误码 23514（违反检查约束）',
          code === null ? '插入成功了' : `报错，错误码 ${code}`,
        );
      } else {
        check(
          code === null,
          `${item.label}是合规的，不该被拒绝：长度要在去掉首尾空白之后再算`,
          '插入成功',
          `报错，错误码 ${code}`,
        );
      }
    }
    await insertSession(pool, 'ses_ok', 'user_1');
    const message =
      'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)';
    const role = await sqlError(pool, message, ['msg_1', 'ses_ok', 'system', '你好', time(1)]);
    check(
      role === '23514',
      '直接用 SQL 插入 role 为 system 的消息，数据库应当拒绝：role 只能是 user 或 assistant',
      '报错，错误码 23514（违反检查约束）',
      role === null ? '插入成功了' : `报错，错误码 ${role}`,
    );
  });
});

test('给不存在的会话加消息会被拒绝；删除会话时它的消息一起删除', async () => {
  await withDatabase(async ({ pool }) => {
    const message =
      'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)';
    const orphan = await sqlError(pool, message, ['msg_x', 'ses_missing', 'user', '你好', time(1)]);
    check(
      orphan === '23503',
      '直接用 SQL 给不存在的会话 ses_missing 插入消息，数据库应当用外键约束拒绝它',
      '报错，错误码 23503（违反外键约束）',
      orphan === null ? '插入成功了，库里多了一条不属于任何会话的消息' : `报错，错误码 ${orphan}`,
    );
    await insertSession(pool, 'ses_a', 'user_1');
    await insertSession(pool, 'ses_b', 'user_1');
    for (const [id, session] of [
      ['msg_a1', 'ses_a'],
      ['msg_a2', 'ses_a'],
      ['msg_b1', 'ses_b'],
    ] as const) {
      await pool.query(message, [id, session, 'user', '你好', time(1)]);
    }
    const deleted = await sqlError(pool, 'delete from sessions where id = $1', ['ses_a']);
    check(
      deleted === null,
      '删除还有消息的会话 ses_a 被拒绝了：外键要写 on delete cascade，删除会话时连带删除它的消息',
      '删除成功，ses_a 的 2 条消息一起删除',
      `报错，错误码 ${deleted}`,
    );
    const left = await pool.query<{ id: string }>('select id from messages order by id');
    const ids = left.rows.map((row) => row.id).join('、');
    check(
      ids === 'msg_b1',
      '删除会话 ses_a 之后，它的消息应当一起删除，别的会话的消息不受影响',
      '只剩 msg_b1',
      `剩下 ${ids === '' ? '（无）' : ids}`,
    );
  });
});

/** 数据库报了错（带 SQLSTATE 错误码）：多半是值被拼进 SQL 后，引号截断了语句 */
function spliceHint(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)
    ? '数据库报了错，值被拼进了 SQL 字符串，引号、分号改变了语句。改用 $1、$2 占位符传参'
    : undefined;
}

test('标题、内容和编号里带引号、分号时原样存取，不会被当成 SQL 执行', async () => {
  await withDatabase(async ({ pool }) => {
    const repository = createPgSessionRepository(pool);
    const title = `it's; drop table messages; --`;
    const content = `'); delete from sessions; --`;
    const session = {
      id: 'ses_q',
      ownerId: "user_'1",
      title,
      createdAt: time(0),
      updatedAt: time(0),
    };
    await call('create', () => repository.create(session), spliceHint);
    await call(
      'addMessage',
      () =>
        repository.addMessage({
          id: 'msg_q',
          sessionId: 'ses_q',
          role: 'user',
          content,
          createdAt: time(1),
        }),
      spliceHint,
    );
    const renamed = `改成 '; truncate sessions; --`;
    await call('rename', () => repository.rename('ses_q', renamed, time(2)), spliceHint);

    const tables = await pool.query<{ n: string }>(
      "select count(*) as n from pg_tables where schemaname = 'public' and tablename in ('sessions', 'messages')",
    );
    check(
      tables.rows[0]?.n === '2',
      '有一张表不见了：标题或内容被拼进了 SQL 当成语句执行。值要用 $1、$2 占位符交给 pg，不要拼字符串',
      'sessions、messages 两张表都在',
      `只剩 ${tables.rows[0]?.n ?? 0} 张`,
    );
    const saved = await call('get', () => repository.get('ses_q'), spliceHint);
    check(
      saved?.title === renamed,
      '改名后读回来的标题和传进去的不一样',
      renamed,
      saved === null ? 'get 返回 null' : String(saved?.title),
    );
    const messages = await call('listMessages', () => repository.listMessages('ses_q'), spliceHint);
    check(
      messages.length === 1 && messages[0]?.content === content,
      '消息内容没有原样存下来',
      content,
      messages.map((message) => message.content).join(' | ') || '（没有消息）',
    );
    // 经典的注入：编号里带 ' or '1'='1，拼进 SQL 就成了「所有行」
    const injected = await call(
      'listMessages',
      () => repository.listMessages("ses_none' or '1'='1"),
      spliceHint,
    );
    check(
      injected.length === 0,
      "listMessages(\"ses_none' or '1'='1\") 不该查到任何消息：编号被拼进了 WHERE，条件变成了永远成立",
      '空数组',
      `查到了 ${injected.length} 条消息`,
    );
    const nobody = await call('get', () => repository.get("x' or '1'='1"), spliceHint);
    check(
      nobody === null,
      "get(\"x' or '1'='1\") 应当返回 null：编号被拼进了 SQL",
      'null',
      JSON.stringify(nobody),
    );
  });
});

// listWithLastMessage 的场景：三个会话，活跃时间分别来自最后一条消息和 updatedAt
async function seedActivity(pool: Pool) {
  const repository = createPgSessionRepository(pool);
  const owner = 'user_a';
  const sessions = [
    { id: 'ses_old', updated: 0 }, // 更新得早，但 50 分钟时有新消息
    { id: 'ses_new', updated: 40 }, // 没有消息，按 updatedAt
    { id: 'ses_mid', updated: 20 }, // 最后一条消息在 30 分钟
  ];
  for (const item of sessions) await insertSession(pool, item.id, owner, item.updated);
  await insertSession(pool, 'ses_other', 'user_b', 99); // 别人的会话
  const message =
    'insert into messages (id, session_id, role, content, created_at) values ($1, $2, $3, $4, $5)';
  const rows: [string, string, number][] = [
    ['msg_1', 'ses_old', 5],
    ['msg_2', 'ses_old', 50],
    ['msg_0', 'ses_old', 50], // 和 msg_2 同一时刻：按 id 从大到小，最后一条是 msg_2
    ['msg_3', 'ses_mid', 30],
    ['msg_4', 'ses_mid', 10],
    ['msg_9', 'ses_other', 120],
  ];
  for (const [id, session, minutes] of rows) {
    await pool.query(message, [id, session, 'assistant', `内容 ${id}`, time(minutes)]);
  }
  return { repository, owner };
}

test('listWithLastMessage 给每个会话带上最后一条消息，按最近活跃从新到旧排列', async () => {
  await withDatabase(async ({ pool }) => {
    const { repository, owner } = await seedActivity(pool);
    const listed = await call('listWithLastMessage', () =>
      repository.listWithLastMessage(owner, 10),
    );
    const describe = (items: typeof listed) =>
      items.map((item) => `${item.session.id}(${item.lastMessage?.id ?? '无消息'})`).join(' → ');
    const expected = 'ses_old(msg_2) → ses_new(无消息) → ses_mid(msg_3)';
    check(
      describe(listed) === expected,
      '顺序或最后一条消息不对。活跃时间：有消息的看最后一条消息的 created_at，没有消息的看 updated_at；最后一条消息按 created_at 最新、同一时刻按 id 最大取',
      expected,
      describe(listed) || '（空）',
    );
    const last = listed[0]?.lastMessage;
    check(
      last?.sessionId === 'ses_old' && last.createdAt === time(50) && last.role === 'assistant',
      '最后一条消息的字段不完整：sessionId、role、content、createdAt 都要带上，时间是 ISO 字符串',
      JSON.stringify({
        id: 'msg_2',
        sessionId: 'ses_old',
        role: 'assistant',
        content: '内容 msg_2',
        createdAt: time(50),
      }),
      JSON.stringify(last),
    );
    const limited = await call('listWithLastMessage', () =>
      repository.listWithLastMessage(owner, 2),
    );
    check(
      limited.length === 2,
      'limit 为 2 时应当只返回最活跃的 2 个会话',
      '2 个',
      `${limited.length} 个`,
    );
  });
});

test('listWithLastMessage 只发 1 条 SQL，会话再多也一样', async () => {
  await withDatabase(async ({ pool }) => {
    const repository = createPgSessionRepository(pool);
    const run = randomBytes(3).toString('hex');
    for (let index = 0; index < 30; index += 1) {
      const id = `ses_${run}_${String(index).padStart(2, '0')}`;
      await insertSession(pool, id, 'user_n', index);
      await pool.query(
        "insert into messages (id, session_id, role, content, created_at) values ($1, $2, 'user', 'x', $3)",
        [`msg_${run}_${index}`, id, time(100 + index)],
      );
    }
    const recorder = recordQueries(pool);
    let listed: Awaited<ReturnType<typeof repository.listWithLastMessage>>;
    try {
      listed = await call('listWithLastMessage', () =>
        repository.listWithLastMessage('user_n', 30),
      );
    } finally {
      recorder.stop();
    }
    check(
      listed.length === 30 && listed.every((item) => item.lastMessage !== null),
      '先满足上一条要求：30 个会话、每个都有消息，应当全部带着最后一条消息返回',
      '30 项，每项都有 lastMessage',
      `${listed.length} 项，其中 ${listed.filter((item) => item.lastMessage === null).length} 项没有 lastMessage`,
    );
    check(
      recorder.count() === 1,
      '列出 30 个会话发了不止 1 条 SQL：先查会话、再逐个查最后一条消息就是 N+1。用 LATERAL 或窗口函数在一条 SQL 里取出来',
      '1 条 SQL',
      `${recorder.count()} 条 SQL`,
    );
  });
});

test('查询出错后连接还回池里，之后的查询不会卡住', async () => {
  // 连接池最多 2 条连接：只要有 2 次借了不还，第 3 次借连接就会一直排队
  await withDatabase(async ({ pool }) => {
    const value = await call('withClient', () =>
      withClient(
        pool,
        async (client) => (await client.query<{ n: number }>('select 1 as n')).rows[0]?.n,
      ),
    );
    check(value === 1, 'withClient 要返回 work 的结果', '1', JSON.stringify(value));

    // work 先等一会儿再借一条连接：借给 work 的连接要是已经还回池里，这次借到的就是它自己
    const lentTwice = await call('withClient', () =>
      withClient(pool, async (client) => {
        await setTimeout(50);
        const other = await pool.connect();
        other.release();
        return other === client;
      }),
    );
    check(
      lentTwice === false,
      'work 还没结束，借给它的连接已经还回池里、又被别人借走了：finally 在 work 结束之前就执行了。return 后面要写 await work(client)',
      'work 结束之前，这条连接不会借给别人',
      'work 等待期间再借连接，借到的就是 work 手里这一条',
    );

    // 每次最多等 3 秒：出错时不还连接的话，第 3 次借连接会一直排队
    const errors: unknown[] = [];
    let hungAt = 0;
    for (let attempt = 1; attempt <= 3 && hungAt === 0; attempt += 1) {
      const outcome = await within(
        withClient(pool, (client) => client.query('select 1 / 0')),
        3000,
      );
      if (outcome.hung === true) hungAt = attempt;
      else if ('error' in outcome) errors.push(outcome.error);
    }
    if (hungAt === 0) {
      const next = await within(
        withClient(pool, (client) => client.query('select 2')),
        3000,
      );
      if (next.hung === true) hungAt = 4;
    }
    check(
      hungAt === 0,
      `连接池最多 2 条连接。work 里的查询出错之后，第 ${hungAt} 次借连接等了 3 秒还没借到：出错时连接没有还回池里。release 要放在 finally 里`,
      '每次都马上借到连接',
      `第 ${hungAt} 次借连接时池里共 ${pool.totalCount} 条连接、空闲 ${pool.idleCount} 条，等了 3 秒还在排队`,
    );
    check(
      errors.length === 3 &&
        errors.every((error) => (error as { code?: unknown }).code === '22012'),
      'work 里的查询出错时，withClient 要把数据库的错误原样抛给调用方',
      '3 次都抛出除以零的错误（错误码 22012）',
      errors.length === 0 ? '没有抛错' : errors.map(describeError).join('；'),
    );
    check(
      pool.totalCount === pool.idleCount,
      '用完之后还有连接没还回池里',
      '所有连接都空闲',
      `共 ${pool.totalCount} 条连接，空闲 ${pool.idleCount} 条`,
    );
  }, 2);
});
