import type { FastifyInstance } from 'fastify';
import { afterEach, test } from 'vitest';
import { API_KEYS, auth, check, exported, load } from './support.ts';

type CreateServer = (config: {
  store: 'memory';
  apiKeys: ReadonlyMap<string, string>;
}) => FastifyInstance | Promise<FastifyInstance>;

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function startMemoryServer(): Promise<FastifyInstance> {
  const main = await load<Record<string, unknown>>('main.ts', '它是组装根，要导出 createServer');
  const createServer = exported<CreateServer>(main, 'createServer', 'main.ts');
  app = await createServer({ store: 'memory', apiKeys: API_KEYS });
  return app;
}

interface Reply {
  status: number;
  body: Record<string, unknown>;
  text: string;
}

async function call(
  server: FastifyInstance,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  user: 'alice' | 'bob',
  payload?: unknown,
): Promise<Reply> {
  const response = await server.inject({
    method,
    url,
    headers: auth(user),
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  let body: Record<string, unknown> = {};
  try {
    body = response.json();
  } catch {
    // 不是 JSON 时留空，下面按状态码和原文报
  }
  return { status: response.statusCode, body, text: response.body };
}

function expectStatus(reply: Reply, status: number, what: string): void {
  check(
    reply.status === status,
    `${what}的状态码不对`,
    String(status),
    `${reply.status}，响应：${reply.text}`,
  );
}

interface SessionJson {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

async function createSession(server: FastifyInstance, user: 'alice' | 'bob', title: string) {
  const reply = await call(server, 'POST', '/api/sessions', user, { title });
  expectStatus(reply, 201, `POST /api/sessions 创建「${title}」`);
  return reply.body['session'] as SessionJson;
}

test('接口行为不变：创建、读取、改名会话和收发消息，状态码和响应格式与原来一样', async () => {
  const server = await startMemoryServer();
  const created = await createSession(server, 'alice', '  第一个会话  ');
  check(
    JSON.stringify(Object.keys(created ?? {}).sort()) ===
      JSON.stringify(['created_at', 'id', 'title', 'updated_at']),
    '创建会话返回的 session 字段不对',
    'id、title、created_at、updated_at 四个字段',
    JSON.stringify(created),
  );
  check(
    created.title === '第一个会话' &&
      created.id.startsWith('ses_') &&
      created.created_at === created.updated_at,
    '新建的会话不对：标题要去掉首尾空白，编号以 ses_ 开头，created_at 和 updated_at 相同',
    '{"title":"第一个会话","id":"ses_…", created_at 等于 updated_at}',
    JSON.stringify(created),
  );
  const read = await call(server, 'GET', `/api/sessions/${created.id}`, 'alice');
  expectStatus(read, 200, 'GET /api/sessions/:id');
  check(
    JSON.stringify(read.body['session']) === JSON.stringify(created),
    '读出来的会话和创建时返回的不一样',
    JSON.stringify(created),
    JSON.stringify(read.body['session']),
  );
  const renamed = await call(server, 'PATCH', `/api/sessions/${created.id}`, 'alice', {
    title: '改过的标题',
  });
  expectStatus(renamed, 200, 'PATCH /api/sessions/:id');
  const after = renamed.body['session'] as SessionJson;
  check(
    after?.title === '改过的标题' &&
      after.updated_at >= created.updated_at &&
      after.created_at === created.created_at,
    '改名后的会话不对：标题要变，updated_at 要更新，created_at 不变',
    '标题「改过的标题」，updated_at 不早于原来的',
    JSON.stringify(after),
  );
  const tooLong = await call(server, 'POST', '/api/sessions', 'alice', { title: '长'.repeat(61) });
  check(
    tooLong.status === 400 &&
      JSON.stringify(tooLong.body['error']).includes('"code":"invalid_request"'),
    '61 个字的标题应当返回 400，错误码 invalid_request',
    '400 {"error":{"code":"invalid_request",…}}',
    `${tooLong.status} ${tooLong.text}`,
  );
  const sent = await call(server, 'POST', `/api/sessions/${created.id}/messages`, 'alice', {
    role: 'user',
    content: '你好',
  });
  expectStatus(sent, 201, 'POST /api/sessions/:id/messages');
  const listed = await call(server, 'GET', `/api/sessions/${created.id}/messages`, 'alice');
  const messages = listed.body['messages'] as
    { content?: string; session_id?: string }[] | undefined;
  check(
    listed.status === 200 &&
      messages?.length === 1 &&
      messages[0]?.content === '你好' &&
      messages[0]?.session_id === created.id,
    '读消息列表没有读到刚发的那条消息',
    '200，messages 里有 1 条「你好」',
    `${listed.status} ${listed.text}`,
  );
});

test('接口行为不变：列表从新到旧，用 next_cursor 翻页不重不漏，坏游标返回 400', async () => {
  const server = await startMemoryServer();
  const created: SessionJson[] = [];
  for (let i = 1; i <= 5; i += 1) created.push(await createSession(server, 'alice', `会话 ${i}`));
  // 第 2 个改名后应当排到最前。先等几毫秒，保证改名的时间晚于前面所有的创建时间
  await new Promise((resolve) => setTimeout(resolve, 10));
  await call(server, 'PATCH', `/api/sessions/${created[1]!.id}`, 'alice', { title: '最近改过' });
  const all = await call(server, 'GET', '/api/sessions?limit=100', 'alice');
  const full = (all.body['sessions'] as SessionJson[] | undefined) ?? [];
  check(
    full.length === 5 && full[0]?.id === created[1]!.id,
    '列表应当有 5 个会话，刚改过名的排第一',
    `5 个，第一个是 ${created[1]!.id}`,
    `${full.length} 个：${full.map((s) => s.title).join('、')}`,
  );
  const sorted = full.every((s, i) => i === 0 || full[i - 1]!.updated_at >= s.updated_at);
  check(
    sorted,
    '列表没有按 updated_at 从新到旧排',
    '从新到旧',
    full.map((s) => s.updated_at).join('、'),
  );

  const paged: string[] = [];
  let url = '/api/sessions?limit=2';
  for (let page = 0; page < 10; page += 1) {
    const reply = await call(server, 'GET', url, 'alice');
    expectStatus(reply, 200, `翻页 GET ${url}`);
    for (const s of (reply.body['sessions'] as SessionJson[]) ?? []) paged.push(s.id);
    const next = reply.body['next_cursor'];
    if (typeof next !== 'string') break;
    url = `/api/sessions?limit=2&before=${encodeURIComponent(next)}`;
  }
  check(
    paged.join() === full.map((s) => s.id).join(),
    '每页 2 个、用 next_cursor 一页页翻下来，和一次取全部的结果不一样',
    full.map((s) => s.title).join('、'),
    paged.map((id) => full.find((s) => s.id === id)?.title ?? id).join('、'),
  );
  const exact = await call(server, 'GET', '/api/sessions?limit=5', 'alice');
  check(
    exact.body['next_cursor'] === null,
    '一共 5 个会话，limit=5 一页正好取完，后面没有了，next_cursor 应当是 null。' +
      '只取 limit 条、取满就给游标，最后一页正好满时会多给一个游标，再翻一页是空的：要多取一条判断后面还有没有',
    'next_cursor: null',
    `next_cursor: ${JSON.stringify(exact.body['next_cursor'])}`,
  );
  const bad = await call(server, 'GET', '/api/sessions?before=not-a-cursor', 'alice');
  check(
    bad.status === 400 && JSON.stringify(bad.body['error']).includes('"before"'),
    '游标格式不对时应当返回 400，details.fields 里有 before',
    '400 {"error":{"code":"invalid_request",…,"details":{"fields":["before"]}}}',
    `${bad.status} ${bad.text}`,
  );
});

test('接口行为不变：别人的会话和不存在的会话一样返回 404', async () => {
  const server = await startMemoryServer();
  const mine = await createSession(server, 'alice', 'alice 的会话');
  const missing = await call(server, 'GET', '/api/sessions/ses_does_not_exist', 'bob');
  const attempts: [string, Reply][] = [
    ['GET 别人的会话', await call(server, 'GET', `/api/sessions/${mine.id}`, 'bob')],
    [
      'PATCH 别人的会话',
      await call(server, 'PATCH', `/api/sessions/${mine.id}`, 'bob', { title: '偷改' }),
    ],
    [
      '给别人的会话发消息',
      await call(server, 'POST', `/api/sessions/${mine.id}/messages`, 'bob', {
        role: 'user',
        content: 'x',
      }),
    ],
    ['读别人的消息', await call(server, 'GET', `/api/sessions/${mine.id}/messages`, 'bob')],
    ['GET 不存在的会话', missing],
  ];
  for (const [what, reply] of attempts) {
    check(
      reply.status === 404 && reply.text === missing.text,
      `${what}应当返回 404，响应和「不存在」完全一样，不暴露会话是否存在`,
      `404 ${missing.text}`,
      `${reply.status} ${reply.text}`,
    );
  }
  const own = await call(server, 'GET', `/api/sessions/${mine.id}`, 'alice');
  check(
    (own.body['session'] as SessionJson | undefined)?.title === 'alice 的会话',
    'bob 的请求不应当改动 alice 的会话',
    '标题仍是「alice 的会话」',
    own.text,
  );
  const bobList = await call(server, 'GET', '/api/sessions', 'bob');
  check(
    ((bobList.body['sessions'] as unknown[] | undefined) ?? []).length === 0,
    'bob 的列表里不应当有 alice 的会话',
    '空列表',
    bobList.text,
  );
});
