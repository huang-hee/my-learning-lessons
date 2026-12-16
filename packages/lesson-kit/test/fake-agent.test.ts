import { afterEach, describe, expect, it } from 'vitest';
import { startFakeAgent, type FakeAgent } from '../src/fake-agent/index.ts';

let agent: FakeAgent | undefined;
afterEach(async () => {
  await agent?.close();
  agent = undefined;
});

async function start(options?: Parameters<typeof startFakeAgent>[0]): Promise<FakeAgent> {
  agent = await startFakeAgent(options);
  return agent;
}

function call(fake: FakeAgent, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${fake.url}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${fake.apiKey}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

/** 读事件流，按 SSE 格式拆出每条消息的 id 和 data，直到连接结束 */
async function readStream(
  response: Response,
): Promise<{ id: string; type: string; seq: number }[]> {
  const text = await response.text().catch(() => '');
  return parseSse(text);
}

function parseSse(text: string): { id: string; type: string; seq: number }[] {
  return text
    .split('\n\n')
    .filter((block) => block.includes('data: '))
    .map((block) => {
      const id = /^id: (.*)$/m.exec(block)?.[1] ?? '';
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as {
        type: string;
        seq: number;
      };
      return { id, type: data.type, seq: data.seq };
    });
}

/** 打开事件流，返回已经读到的文本和用来等待的函数（连接被断开时 done 为 true） */
function openStream(fake: FakeAgent, runId: string, headers: Record<string, string> = {}) {
  const state = { text: '', done: false };
  const finished = (async () => {
    const response = await call(fake, `/v1/runs/${runId}/events`, { headers });
    const reader: ReadableStreamDefaultReader<Uint8Array> = response.body!.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        state.text += decoder.decode(value, { stream: true });
      }
    } catch {
      // 服务端强行断开
    }
    state.done = true;
  })();
  return { state, finished };
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('任务与事件流', () => {
  it('创建任务交给测试脚本，逐个放出的事件按 id 推给客户端，终态事件后关闭连接', async () => {
    const fake = await start();
    const created = await call(fake, '/v1/runs', {
      method: 'POST',
      body: JSON.stringify({ input: '你好' }),
    });
    expect(created.status).toBe(201);
    const run = await fake.nextRun();
    const { run: body } = (await created.json()) as { run: { id: string; status: string } };
    expect(body).toMatchObject({ id: run.id, status: 'queued' });

    const stream = openStream(fake, run.id);
    await until(() => fake.openConnections() === 1);
    run.start();
    run.delta('你');
    run.delta('好');
    run.endMessage();
    run.complete();
    await stream.finished;
    expect(parseSse(stream.state.text).map((event) => [event.id, event.type])).toEqual([
      ['1', 'run.started'],
      ['2', 'message.delta'],
      ['3', 'message.delta'],
      ['4', 'message.completed'],
      ['5', 'run.completed'],
    ]);
    expect(fake.openConnections()).toBe(0);
    expect(run.snapshot()).toMatchObject({ status: 'completed', output: '你好', last_seq: 5 });
    const messages = (await (
      await call(fake, `/v1/sessions/${run.sessionId}/messages`)
    ).json()) as {
      messages: { role: string; content: string }[];
    };
    expect(messages.messages.map((message) => [message.role, message.content])).toEqual([
      ['user', '你好'],
      ['assistant', '你好'],
    ]);
  });

  it('Last-Event-ID 优先于 after 补发；已结束且游标到头时返回 204；游标不合法返回 400', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    run.start();
    run.delta('a');
    run.delta('b');
    run.endMessage();
    run.complete();
    const replay = await readStream(
      await call(fake, `/v1/runs/${run.id}/events?after=1`, { headers: { 'Last-Event-ID': '3' } }),
    );
    expect(replay.map((event) => event.seq)).toEqual([4, 5]);
    expect(
      (await readStream(await call(fake, `/v1/runs/${run.id}/events?after=2`))).map((e) => e.seq),
    ).toEqual([3, 4, 5]);
    expect((await call(fake, `/v1/runs/${run.id}/events?after=5`)).status).toBe(204);
    const bad = await call(fake, `/v1/runs/${run.id}/events?after=9`);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'invalid_cursor' } });
  });

  it('在第 N 个事件后断开连接、重复投递同一个事件', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    const first = openStream(fake, run.id);
    await until(() => fake.openConnections() === 1);
    run.cutAfter(2);
    run.start();
    run.delta('a');
    run.delta('b'); // 断开前紧接着放出的事件不能再发给这条连接
    await first.finished;
    expect(parseSse(first.state.text).map((event) => event.seq)).toEqual([1, 2]);

    const second = openStream(fake, run.id, { 'Last-Event-ID': '2' });
    await until(() => second.state.text.includes('id: 3'));
    run.redeliver(3);
    run.endMessage();
    run.complete();
    await second.finished;
    expect(parseSse(second.state.text).map((event) => event.seq)).toEqual([3, 3, 4, 5]);
  });
});

describe('断线与重复投递的边界', () => {
  it('同步连续放出多个事件时，断线后面的事件一个都不再发出', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    const stream = openStream(fake, run.id);
    await until(() => fake.openConnections() === 1);
    run.cutAfter(2);
    run.start();
    run.delta('一');
    run.delta('二');
    run.delta('三');
    await stream.finished;
    expect(parseSse(stream.state.text).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('补发时到了断线的那个事件就停下，后面的不再补', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    run.start();
    run.delta('一');
    run.delta('二');
    run.delta('三');
    run.cutAfter(2);
    const stream = openStream(fake, run.id);
    await stream.finished;
    expect(parseSse(stream.state.text).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('连接结束后再重复投递、心跳到点，都不会抛出未捕获的异常', async () => {
    const errors: unknown[] = [];
    const onError = (error: unknown) => errors.push(error);
    process.on('uncaughtException', onError);
    try {
      const fake = await start({ heartbeatMs: 1 });
      const run = fake.createRun('问题');
      const stream = openStream(fake, run.id);
      await until(() => fake.openConnections() === 1);
      run.start();
      run.delta('x');
      run.endMessage();
      run.complete();
      run.redeliver(2);
      await stream.finished;
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(parseSse(stream.state.text).map((event) => event.seq)).toEqual([1, 2, 3, 4]);
      expect(errors).toEqual([]);
    } finally {
      process.off('uncaughtException', onError);
    }
  });

  it('skipDelivery 不能跳过终态事件，也不能跳过已经放出的事件', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    run.start();
    expect(() => run.skipDelivery(1)).toThrow(/已经放出/);
    run.skipDelivery(2);
    expect(() => run.cancel()).toThrow(/不能跳过终态事件/);
    expect(run.status).toBe('running');
  });

  it('skipDelivery 让某个事件只持久化、不推给当时的连接，重新订阅时能补上', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    const first = openStream(fake, run.id);
    await until(() => fake.openConnections() === 1);
    run.start();
    run.skipDelivery(2);
    run.delta('a');
    run.delta('b');
    await until(() => first.state.text.includes('id: 3'));
    expect(parseSse(first.state.text).map((event) => event.seq)).toEqual([1, 3]);
    run.disconnect();
    await first.finished;

    const second = openStream(fake, run.id);
    await until(() => second.state.text.includes('id: 3'));
    run.endMessage();
    run.complete();
    await second.finished;
    expect(parseSse(second.state.text).map((event) => event.seq)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('与 Node 参考实现一致的细节', () => {
  it('approve 的参数按工具 Schema 校验，422 的字段列法与 Node 实现一致；不认识的工具不校验', async () => {
    const fake = await start();
    const run = fake.createRun('记一下');
    run.start();
    const callId = run.requireApproval('save_note', { title: '标题', content: '内容' });
    const path = `/v1/runs/${run.id}/approvals/${callId}`;
    const invalid = await call(fake, path, {
      method: 'POST',
      body: JSON.stringify({ decision: 'approve', arguments: { text: 'x' } }),
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({
      error: { code: 'invalid_tool_arguments', details: { fields: ['text', 'title', 'content'] } },
    });
    expect(run.status).toBe('waiting_approval');

    const other = fake.createRun('别的工具');
    other.start();
    const otherCall = other.requireApproval('my_tool', { anything: 1 });
    const accepted = await call(fake, `/v1/runs/${other.id}/approvals/${otherCall}`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'approve', arguments: { whatever: true } }),
    });
    expect(accepted.status).toBe(200);
  });

  it('400 按出错的字段分别列出', async () => {
    const fake = await start();
    const run = fake.createRun('记一下');
    run.start();
    const callId = run.requireApproval('save_note', { title: '标题', content: '内容' });
    const approve = async (body: string) => {
      const response = await call(fake, `/v1/runs/${run.id}/approvals/${callId}`, {
        method: 'POST',
        body,
      });
      return ((await response.json()) as { error: { details: { fields: string[] } } }).error.details
        .fields;
    };
    expect(await approve('[]')).toEqual(['body']);
    expect(await approve(JSON.stringify({ decision: 'yes' }))).toEqual(['decision']);
    expect(await approve(JSON.stringify({ decision: 'reject', arguments: {} }))).toEqual([
      'arguments',
    ]);
    expect(await approve(JSON.stringify({ decision: 'approve', arguments: [] }))).toEqual([
      'arguments',
    ]);
    const create = async (body: string, headers: Record<string, string> = {}) => {
      const response = await call(fake, '/v1/runs', { method: 'POST', body, headers });
      return ((await response.json()) as { error: { details: { fields: string[] } } }).error.details
        .fields;
    };
    expect(await create('[]', { 'Idempotency-Key': 'k'.repeat(256) })).toEqual(['body']);
    expect(
      await create(JSON.stringify({ input: '' }), { 'Idempotency-Key': 'k'.repeat(256) }),
    ).toEqual(['Idempotency-Key']);
    expect(await create(JSON.stringify({ input: 1, session_id: 1 }))).toEqual([
      'input',
      'session_id',
    ]);
  });

  it('OPTIONS 免鉴权返回 204；Bearer 后只认空格；末尾斜杠不影响路由', async () => {
    const fake = await start();
    expect((await fetch(`${fake.url}/v1/runs`, { method: 'OPTIONS' })).status).toBe(204);
    const tab = await fetch(`${fake.url}/v1/runs/x`, {
      headers: { Authorization: 'Bearer\ttest-key' },
    });
    expect(tab.status).toBe(401);
    const spaces = await fetch(`${fake.url}/v1/runs/x`, {
      headers: { Authorization: 'bearer  test-key' },
    });
    expect(spaces.status).toBe(404);
    const slash = await call(fake, '/v1/runs/', {
      method: 'POST',
      body: JSON.stringify({ input: '你好' }),
    });
    expect(slash.status).toBe(201);
  });

  it('没有 run.started 时 steps 为 0', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    run.cancel();
    expect(run.snapshot()).toMatchObject({ status: 'cancelled', steps: 0 });
  });
});

describe('确认、取消与脚本化的响应', () => {
  it('approve 写入 tool.approval_resolved 并回到 running；决定不同返回 409；reject 不能带参数', async () => {
    const fake = await start();
    const run = fake.createRun('记一下');
    run.start();
    const callId = run.requireApproval('save_note', { title: '标题', content: '内容' });
    expect(run.status).toBe('waiting_approval');
    const path = `/v1/runs/${run.id}/approvals/${callId}`;
    expect(
      (
        await call(fake, path, {
          method: 'POST',
          body: JSON.stringify({ decision: 'reject', arguments: {} }),
        })
      ).status,
    ).toBe(400);
    const approved = await call(fake, path, {
      method: 'POST',
      body: JSON.stringify({ decision: 'approve', arguments: { title: '改过', content: '内容' } }),
    });
    expect(approved.status).toBe(200);
    expect(run.status).toBe('running');
    expect(run.events.at(-1)).toMatchObject({
      type: 'tool.approval_resolved',
      data: { decision: 'approve', arguments: { title: '改过' } },
    });
    expect(
      (await call(fake, path, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) }))
        .status,
    ).toBe(200);
    const conflict = await call(fake, path, {
      method: 'POST',
      body: JSON.stringify({ decision: 'reject' }),
    });
    expect(await conflict.json()).toMatchObject({ error: { code: 'approval_conflict' } });
  });

  it('取消未结束的任务写入 run.cancelled；已结束的不变', async () => {
    const fake = await start();
    const run = fake.createRun('问题');
    run.start();
    const response = await call(fake, `/v1/runs/${run.id}/cancel`, { method: 'POST' });
    expect(await response.json()).toMatchObject({ run: { status: 'cancelled' } });
    expect(run.events.map((event) => event.type)).toEqual(['run.started', 'run.cancelled']);
    await call(fake, `/v1/runs/${run.id}/cancel`, { method: 'POST' });
    expect(run.events).toHaveLength(2);
  });

  it('respondNext 返回指定错误码、延迟响应；请求带的请求头都记下来', async () => {
    const fake = await start();
    fake.respondNext('createRun', { status: 409, code: 'session_busy' });
    const busy = await call(fake, '/v1/runs', {
      method: 'POST',
      body: JSON.stringify({ input: '你好' }),
      headers: { 'Idempotency-Key': 'idem-1' },
    });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ error: { code: 'session_busy' } });
    expect(fake.requests[0]).toMatchObject({
      method: 'POST',
      path: '/v1/runs',
      headers: { 'idempotency-key': 'idem-1', authorization: 'Bearer test-key' },
      body: { input: '你好' },
    });

    // 同一个接口的脚本排队，按顺序消费；没给错误码时按接口和状态码推断
    fake.respondNext('getRun', { status: 404, times: 2 });
    fake.respondNext('getRun', { status: 204 });
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await call(fake, '/v1/runs/run_x')).status);
    expect(statuses).toEqual([404, 404, 204]);
    fake.respondNext('approve', { status: 409 });
    const approve = await call(fake, '/v1/runs/run_x/approvals/call_x', {
      method: 'POST',
      body: '{}',
    });
    expect(await approve.json()).toMatchObject({ error: { code: 'run_not_waiting_approval' } });
    fake.respondNext('events', { status: 400 });
    const events = await call(fake, '/v1/runs/run_x/events');
    expect(await events.json()).toMatchObject({ error: { code: 'invalid_cursor' } });

    fake.respondNext('createRun', { delayMs: 150 });
    const started = Date.now();
    expect(
      (await call(fake, '/v1/runs', { method: 'POST', body: JSON.stringify({ input: '你好' }) }))
        .status,
    ).toBe(201);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });

  it('没有密钥返回 401；放出不符合规格的事件时直接报错', async () => {
    const fake = await start();
    const response = await fetch(`${fake.url}/v1/runs/run_x`);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    const run = fake.createRun('问题');
    expect(() => run.emit('message.delta', { delta: '' })).toThrow(/不符合规格/);
  });

  it('同一幂等键、同样内容返回 200 和同一个任务；会话里有未结束的任务时返回 409 session_busy', async () => {
    const fake = await start();
    const init = {
      method: 'POST',
      body: JSON.stringify({ input: '你好' }),
      headers: { 'Idempotency-Key': 'k1' },
    };
    const first = (await (await call(fake, '/v1/runs', init)).json()) as {
      run: { id: string; session_id: string };
    };
    const again = await call(fake, '/v1/runs', init);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ run: { id: first.run.id } });
    const busy = await call(fake, '/v1/runs', {
      method: 'POST',
      body: JSON.stringify({ input: '再问', session_id: first.run.session_id }),
    });
    expect(await busy.json()).toMatchObject({ error: { code: 'session_busy' } });
  });
});
