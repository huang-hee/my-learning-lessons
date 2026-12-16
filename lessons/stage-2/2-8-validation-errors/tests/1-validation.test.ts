import { test } from 'vitest';
import {
  buildJudgeApp,
  call,
  fieldsOf,
  memoryRepository,
  unifiedProblem,
  type Reply,
} from './harness.ts';
import { check } from './support.ts';

function expectInvalid(reply: Reply, what: string, fields: string[]): void {
  const problem = unifiedProblem(reply, 'invalid_request');
  check(
    reply.status === 400 && problem === null,
    `${what}，应当返回 400，错误码 invalid_request${problem === null ? '' : `（${problem}）`}`,
    '400 {"error":{"code":"invalid_request","message":"…","details":{"fields":[…]}}}',
    `${reply.status} ${reply.text}`,
  );
  const got = fieldsOf(reply);
  const missing = fields.filter((field) => !got.includes(field));
  check(
    missing.length === 0,
    `${what}：details.fields 要列出全部出错的字段，少了 ${missing.join('、')}`,
    JSON.stringify(fields),
    JSON.stringify(got),
  );
}

test('请求体有多处不合法时，一次返回 400 invalid_request，details.fields 列出全部出错的字段', async () => {
  const { app } = await buildJudgeApp();
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: '会话' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? 'ses_judge_1';
  const reply = await call(app, 'POST', `/api/sessions/${id}/messages`, {
    payload: { role: 'system', content: 42 },
  });
  expectInvalid(reply, 'role 不是 user / assistant、content 不是字符串', ['role', 'content']);
  const notObject = await call(app, 'POST', '/api/sessions', { payload: ['title'] });
  expectInvalid(notObject, '请求体是数组而不是对象', ['body']);
});

test('请求体里有没声明的字段时返回 400，details.fields 列出这些字段', async () => {
  const repository = memoryRepository();
  const { app } = await buildJudgeApp({ repository });
  const reply = await call(app, 'POST', '/api/sessions', {
    payload: { title: '会话', ownerId: 'user_bob', id: 'ses_hack' },
  });
  expectInvalid(reply, '创建会话时多传了 ownerId 和 id', ['ownerId', 'id']);
  check(
    repository.sessions.size === 0,
    '请求被拒绝时不应当创建会话',
    '没有创建会话',
    `创建了 ${repository.sessions.size} 个`,
  );
});

test('查询参数 limit 转成数字：不写时为 20，不是 1～100 的整数时返回 400', async () => {
  const { app } = await buildJudgeApp();
  for (let i = 0; i < 25; i += 1)
    await call(app, 'POST', '/api/sessions', { payload: { title: `会话 ${i}` } });
  for (const [url, count] of [
    ['/api/sessions', 20],
    ['/api/sessions?limit=5', 5],
    ['/api/sessions?limit=100', 25],
  ] as const) {
    const reply = await call(app, 'GET', url);
    const sessions = (reply.body as { sessions?: unknown[] } | null)?.sessions;
    check(
      reply.status === 200 && sessions?.length === count,
      `GET ${url} 返回的会话个数不对（一共有 25 个）`,
      `200，${count} 个`,
      `${reply.status}，${sessions?.length ?? reply.text}`,
    );
  }
  for (const value of ['abc', '0', '101', '2.5', '']) {
    const reply = await call(app, 'GET', `/api/sessions?limit=${value}`);
    expectInvalid(reply, `limit=${value}`, ['limit']);
  }
});
