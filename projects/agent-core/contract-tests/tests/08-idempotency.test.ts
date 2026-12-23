import { describe, expect, it } from 'vitest';
import { scenario, useTarget } from '../src/harness/fixtures.ts';
import { KEY_B } from '../src/harness/target.ts';
import { describeStatuses } from '../src/harness/status.ts';

const fixture = useTarget();
let counter = 0;
const uniqueKey = () => `contract-${Date.now()}-${(counter += 1)}`;

describe('第 8 步 幂等', () => {
  it('同一个 Idempotency-Key、同样的内容重复请求：返回 200 和同一个任务，不新建任务', async () => {
    const api = fixture().api;
    const key = uniqueKey();
    const first = await api.createRun(scenario('default'), { idempotencyKey: key });
    const second = await api.createRun(scenario('default'), {
      idempotencyKey: key,
      expectStatus: 200,
    });
    expect(second.id).toBe(first.id);
    const messages = await api.messages(first.session_id);
    expect(
      messages.filter((message) => message.role === 'user'),
      '重放不应再写入用户消息',
    ).toHaveLength(1);
  });

  it('同一个 Idempotency-Key、同样内容的请求同时到达：只创建一个任务，一个 201、其余 200，没有 500', async () => {
    const api = fixture().api;
    const key = uniqueKey();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        api.request('POST', '/v1/runs', {
          body: { input: scenario('default', '并发重放') },
          headers: { 'Idempotency-Key': key },
        }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses, describeStatuses(responses, [200, 201], '应恰好一个 201，其余为 200')).toEqual(
      [200, 200, 200, 200, 200, 200, 200, 201],
    );
    const ids = new Set(
      responses.map((response) => (response.body as { run: { id: string } }).run.id),
    );
    expect(ids.size, '所有响应应是同一个任务').toBe(1);
  });

  it('幂等重放返回任务的当前状态', async () => {
    const api = fixture().api;
    const key = uniqueKey();
    const first = await api.createRun(scenario('default'), { idempotencyKey: key });
    const ended = await api.waitForEnd(first.id);
    const replay = await api.createRun(scenario('default'), {
      idempotencyKey: key,
      expectStatus: 200,
    });
    expect(replay).toEqual(ended);
  });

  it('幂等重放不受 session_busy 限制', async () => {
    const api = fixture().api;
    const base = await api.createRun(scenario('default'));
    await api.waitForEnd(base.id);
    const key = uniqueKey();
    const first = await api.createRun(scenario('slow'), {
      sessionId: base.session_id,
      idempotencyKey: key,
    });
    const replay = await api.createRun(scenario('slow'), {
      sessionId: base.session_id,
      idempotencyKey: key,
      expectStatus: 200,
    });
    expect(replay.id).toBe(first.id);
  });

  it('同一个 Idempotency-Key、不同的内容返回 409 idempotency_conflict', async () => {
    const api = fixture().api;
    const key = uniqueKey();
    await api.createRun(scenario('default'), { idempotencyKey: key });
    await api.expectError(409, 'idempotency_conflict', 'POST', '/v1/runs', {
      body: { input: scenario('default', '换了内容') },
      headers: { 'Idempotency-Key': key },
    });
  });

  it('同一个 Idempotency-Key、input 相同但 session_id 不同，也算不同的内容，返回 409 idempotency_conflict', async () => {
    const api = fixture().api;
    const base = await api.createRun(scenario('default'));
    await api.waitForEnd(base.id);
    const key = uniqueKey();
    await api.createRun(scenario('default'), { idempotencyKey: key });
    await api.expectError(409, 'idempotency_conflict', 'POST', '/v1/runs', {
      body: { input: scenario('default'), session_id: base.session_id },
      headers: { 'Idempotency-Key': key },
    });
  });

  it('不同的密钥可以使用相同的 Idempotency-Key，各自创建任务', async () => {
    const api = fixture().api;
    const key = uniqueKey();
    const mine = await api.createRun(scenario('default'), { idempotencyKey: key });
    const theirs = await api.as(KEY_B).createRun(scenario('default'), { idempotencyKey: key });
    expect(theirs.id).not.toBe(mine.id);
    // 各自重放，得到的是自己的任务
    const replayMine = await api.createRun(scenario('default'), {
      idempotencyKey: key,
      expectStatus: 200,
    });
    expect(replayMine.id).toBe(mine.id);
  });

  it('Idempotency-Key 恰好 255 个字符时可以使用：发起任务，重放得到同一个任务', async () => {
    const key = uniqueKey().padEnd(255, 'k');
    const first = await fixture().api.createRun(scenario('default'), { idempotencyKey: key });
    const replay = await fixture().api.createRun(scenario('default'), {
      idempotencyKey: key,
      expectStatus: 200,
    });
    expect(replay.id).toBe(first.id);
  });

  it.each([
    ['为空', ''],
    ['超过 255 个字符', 'k'.repeat(256)],
    ['含空格', 'a b'],
    ['含制表符', 'a\tb'],
    ['含非 ASCII 字符', 'caf\u00e9'],
  ])(
    'Idempotency-Key 不合法（%s）返回 400 invalid_request，details.fields 指出 Idempotency-Key',
    async (_, key) => {
      const body = await fixture().api.expectError(400, 'invalid_request', 'POST', '/v1/runs', {
        body: { input: scenario('default') },
        headers: { 'Idempotency-Key': key },
      });
      expect(body.error.details?.fields).toContain('Idempotency-Key');
    },
  );
});
