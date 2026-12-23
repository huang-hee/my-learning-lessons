import { describe, expect, it } from 'vitest';
import { scenario, useTarget } from '../src/harness/fixtures.ts';
import { expectStatus } from '../src/harness/status.ts';

const fixture = useTarget();

describe('第 2 步 发起任务', () => {
  it('发起任务返回 201 和创建那一刻的快照：状态 queued，steps 和 last_seq 为 0，input 原样保存', async () => {
    const input = scenario('slow', '你好 👋');
    const run = await fixture().api.createRun(input);
    expect(run).toMatchObject({
      input,
      status: 'queued',
      steps: 0,
      last_seq: 0,
      output: null,
      error: null,
    });
  });

  it('查询任务返回与创建时相同的 id、会话和输入', async () => {
    const created = await fixture().api.createRun(scenario('slow'));
    const fetched = await fixture().api.getRun(created.id);
    expect(fetched).toMatchObject({
      id: created.id,
      session_id: created.session_id,
      input: created.input,
    });
    expect(fetched.created_at).toBe(created.created_at);
  });

  it('不传 session_id 时每个任务新建一个会话', async () => {
    const first = await fixture().api.createRun(scenario('slow'));
    const second = await fixture().api.createRun(scenario('slow'));
    expect(first.session_id).not.toBe(second.session_id);
  });

  it('session_id 为 null 时等同于不传，新建会话', async () => {
    const response = await fixture().api.request('POST', '/v1/runs', {
      body: { input: scenario('slow'), session_id: null },
    });
    expectStatus(response, 201);
  });

  it('发起任务时把 input 作为第一条 user 消息写入会话', async () => {
    const run = await fixture().api.createRun(scenario('slow', '记下这句话'));
    const messages = await fixture().api.messages(run.session_id);
    expect(messages[0]).toMatchObject({ role: 'user', content: run.input, run_id: run.id });
  });

  it('input 恰好 8000 个字符时可以发起任务', async () => {
    await fixture().api.createRun(scenario('slow').padEnd(8000, '字'));
  });

  it('input 长度按 Unicode 码点计算：8000 个表情可以发起，8001 个返回 400', async () => {
    await fixture().api.createRun('😀'.repeat(8000));
    const body = await fixture().api.expectError(400, 'invalid_request', 'POST', '/v1/runs', {
      body: { input: '😀'.repeat(8001) },
    });
    expect(body.error.details?.fields).toContain('input');
  });

  it.each([
    [
      '请求体不是 JSON',
      { rawBody: '{"input":', headers: { 'Content-Type': 'application/json' } },
      'body',
    ],
    ['请求体是数组', { body: [{ input: '你好' }] }, 'body'],
    ['缺少 input', { body: {} }, 'input'],
    ['input 不是字符串', { body: { input: 123 } }, 'input'],
    ['input 为空字符串', { body: { input: '' } }, 'input'],
    ['input 超过 8000 个字符', { body: { input: 'a'.repeat(8001) } }, 'input'],
    ['session_id 不是字符串', { body: { input: '你好', session_id: 123 } }, 'session_id'],
  ])(
    '请求不合法（%s）返回 400 invalid_request，details.fields 指出字段',
    async (_, options, field) => {
      const body = await fixture().api.expectError(
        400,
        'invalid_request',
        'POST',
        '/v1/runs',
        options,
      );
      expect(body.error.details?.fields).toContain(field);
    },
  );

  it('不看 Content-Type：以 text/plain 发送的 JSON 请求体照常处理', async () => {
    const response = await fixture().api.request('POST', '/v1/runs', {
      rawBody: JSON.stringify({ input: scenario('slow') }),
      headers: { 'Content-Type': 'text/plain' },
    });
    expectStatus(response, 201);
  });

  it('请求体超过 1 MiB 返回 400 invalid_request；没有超过时，多余的字段再长也只是忽略', async () => {
    const bodyOf = (bytes: number) => {
      const head = `{"input":"${scenario('slow')}","padding":"`;
      return `${head.padEnd(bytes - 2, 'x')}"}`;
    };
    // 刚好超过的一次就能读完；大得多的请求体还在路上时服务就已发现超限，响应仍要送达
    for (const bytes of [1024 * 1024 + 1, 4 * 1024 * 1024]) {
      const tooLarge = await fixture().api.expectError(400, 'invalid_request', 'POST', '/v1/runs', {
        rawBody: bodyOf(bytes),
        headers: { 'Content-Type': 'application/json' },
      });
      expect(tooLarge.error.details?.fields).toEqual(['body']);
    }
    const accepted = await fixture().api.request('POST', '/v1/runs', {
      rawBody: bodyOf(1024 * 1024),
      headers: { 'Content-Type': 'application/json' },
    });
    expectStatus(accepted, 201);
  });

  it.each([
    ['在 input 里', '{"input":"a\\ud83d"}'],
    ['在会被忽略的字段里', '{"input":"a","other":["\\ude00"]}'],
  ])('字符串里有落单的代理项转义（%s）返回 400 invalid_request', async (_, rawBody) => {
    const body = await fixture().api.expectError(400, 'invalid_request', 'POST', '/v1/runs', {
      rawBody,
      headers: { 'Content-Type': 'application/json' },
    });
    expect(body.error.details?.fields).toEqual(['body']);
  });

  it('session_id 格式不对也按不存在处理，返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'POST', '/v1/runs', {
      body: { input: '你好', session_id: 'abc' },
    });
  });

  it('传入不存在的 session_id 返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'POST', '/v1/runs', {
      body: { input: '你好', session_id: 'ses_missing' },
    });
  });

  it('会话里已有未结束的任务时，再发起返回 409 session_busy', async () => {
    const first = await fixture().api.createRun(scenario('slow'));
    await fixture().api.expectError(409, 'session_busy', 'POST', '/v1/runs', {
      body: { input: '再来一个', session_id: first.session_id },
    });
  });
});
