import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { freePort, startStack } from './stack.mjs';

const controller = new AbortController();
const { signal } = controller;
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

const origin = `http://127.0.0.1:${await freePort()}`;
const terminal = new Set(['run.completed', 'run.failed', 'run.cancelled']);
const sockets = new Set();
const results = [];
let stack;

async function check(name, action) {
  const started = performance.now();
  let failure;
  try {
    signal.throwIfAborted();
    await action();
    console.log(`通过 ${name}`);
  } catch (error) {
    failure = error.stack ?? String(error);
    console.error(`失败 ${name}\n${failure}`);
  } finally {
    for (const socket of sockets) socket.close();
    sockets.clear();
  }
  results.push({ name, failure, seconds: (performance.now() - started) / 1000 });
  return failure === undefined;
}

async function request(path, { method = 'GET', token = stack.demoKey, body, headers } = {}) {
  const response = await fetch(stack.address + '/v1' + path, {
    method,
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    redirect: 'error',
    headers: {
      authorization: `Bearer ${token}`,
      origin,
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function expectStatus(response, status) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}

async function get(path, token) {
  return expectStatus(await request(path, { token }), 200);
}

function post(path, body, token, headers) {
  return request(path, { method: 'POST', token, body, headers });
}

async function createSession(token) {
  const { workspaces } = await get('/workspaces', token);
  assert.ok(workspaces[0]?.id);
  const { session } = expectStatus(
    await post(
      '/sessions',
      {
        workspaceId: workspaces[0].id,
        title: '工作台联调',
      },
      token,
    ),
    201,
  );
  assert.equal(session.workspaceId, workspaces[0].id);
  return session;
}

function create(session, input, idempotencyKey = randomUUID(), token) {
  return post('/runs', { sessionId: session.id, input }, token, {
    'idempotency-key': idempotencyKey,
  });
}

async function startRun(session, input) {
  const { run } = expectStatus(await create(session, input), 201);
  assert.equal(run.sessionId, session.id);
  return run;
}

async function waitFor(label, poll, failureState = () => '') {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const value = await poll();
    if (value) return value;
    await delay(35, undefined, { signal });
  }
  throw new Error(`等待${label}超时${failureState()}`);
}

async function history(run, after = 0) {
  const { events } = await get(`/runs/${run.id}/events?after=${after}`);
  return events;
}

async function waitEvent(run, eventType) {
  return waitFor(eventType, async () =>
    (await history(run)).find((event) => event.eventType === eventType),
  );
}

async function waitStatus(run, status) {
  let actual;
  return waitFor(
    status,
    async () => {
      const { run: current } = await get(`/runs/${run.id}`);
      actual = current.status;
      return current.status === status && current;
    },
    () => `，当前状态为 ${actual}`,
  );
}

async function ticket(token) {
  const { ticket: value, expires_at } = expectStatus(await post('/tickets', {}, token), 201);
  assert.ok(value);
  assert.ok(Date.parse(expires_at) > Date.now());
  return value;
}

async function connect(value, requestOrigin = origin) {
  const url = new URL('/v1/ws', stack.address);
  url.protocol = 'ws:';
  url.searchParams.set('ticket', value);
  const socket = new WebSocket(url, { headers: { origin: requestOrigin } });
  const frames = [];
  sockets.add(socket);
  socket.addEventListener('message', (event) => frames.push(JSON.parse(event.data)));
  socket.addEventListener('close', () => sockets.delete(socket), { once: true });
  await waitFor('WS 连接', () => {
    if (socket.readyState === WebSocket.CLOSED) throw new Error('WS 握手被拒绝');
    return socket.readyState === WebSocket.OPEN;
  });
  return {
    subscribe(id, topic, lastSeq = 0) {
      socket.send(JSON.stringify({ type: 'subscribe', id, topic, last_seq: lastSeq }));
    },
    async frame(id, matches) {
      return waitFor(
        `订阅 ${id} 的事件`,
        () => {
          const found = frames.find((frame) => frame.id === id && matches(frame));
          if (found) return found;
          if (socket.readyState === WebSocket.CLOSED) throw new Error('WS 在事件到达前关闭');
        },
        () => `，最近收到 ${JSON.stringify(frames.slice(-5))}`,
      );
    },
    events(id) {
      return frames.filter((frame) => frame.id === id && frame.type === 'event');
    },
    async close() {
      socket.close();
      await waitFor('WS 退出', () => socket.readyState === WebSocket.CLOSED);
    },
  };
}

function assertReplay(events, run) {
  assert.ok(events.length > 1);
  for (const [index, event] of events.entries()) {
    assert.equal(event.version, 1);
    assert.equal(event.runId, run.id);
    assert.equal(event.seq, index + 1);
    assert.ok(event.requestId);
    assert.ok(event.tenantId);
    assert.ok(Number.isFinite(Date.parse(event.occurredAt)));
  }
  assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  assert.equal(run.lastSeq, events.at(-1).seq);
  assert.equal(events.at(-1).eventType, `run.${run.status}`);
}

async function matrix() {
  await check('创建工作区会话并对并发请求去重，拒绝同键异参', async () => {
    const session = await createSession();
    const { sessions } = await get('/sessions?workspaceId=' + session.workspaceId);
    assert.ok(sessions.some((entry) => entry.id === session.id));
    const key = randomUUID();
    const responses = await Promise.all([
      create(session, '核对幂等请求', key),
      create(session, '核对幂等请求', key),
    ]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
    const [{ body: first }, { body: second }] = responses;
    assert.equal(first.run.id, second.run.id);
    assert.equal(
      expectStatus(await create(session, '变更输入', key), 409).error.code,
      'idempotency_conflict',
    );
    const { runs } = await get('/runs?sessionId=' + session.id);
    assert.deepEqual(
      runs.map(({ id }) => id),
      [first.run.id],
    );
  });

  for (const decision of ['approve', 'reject']) {
    await check(
      decision === 'approve' ? '审批确认后执行工具' : '审批拒绝后继续任务且不执行工具',
      async () => {
        const session = await createSession();
        const run = await startRun(session, '保存一条笔记 [[scenario:tool-approval]]');
        const approval = await waitEvent(run, 'tool.approval_required');
        await waitStatus(run, 'waiting_approval');
        const callId = approval.data.call_id;
        assert.ok(callId);
        const decisionPath = `/runs/${run.id}/approvals/${callId}`;
        expectStatus(await post(decisionPath, { decision }), 200);
        const finalRun = await waitStatus(run, 'completed');
        const events = await history(run);
        assertReplay(events, finalRun);
        const resolved = events.find((event) => event.eventType === 'tool.approval_resolved');
        assert.equal(resolved?.data.decision, decision);
        assert.equal(resolved?.data.call_id, callId);
        const toolEvent = decision === 'approve' ? 'tool.completed' : 'tool.failed';
        assert.ok(
          events.some((event) => event.eventType === toolEvent && event.data.call_id === callId),
        );
        if (decision === 'reject') {
          assert.ok(!events.some((event) => event.eventType === 'tool.completed'));
        }
      },
    );
  }

  await check('差旅场景经审批保存核对笔记，回复保留示例资料引用', async () => {
    const session = await createSession();
    const run = await startRun(
      session,
      '[[scenario:travel-note]] 请核对上海差旅住宿费，并保存核对笔记。',
    );
    const approval = await waitEvent(run, 'tool.approval_required');
    await waitStatus(run, 'waiting_approval');
    const title = '上海差旅费用核对';
    const content =
      '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。\n' +
      '依据：《差旅管理办法》第 4.2 条（示例资料）。';
    const { call_id: callId } = approval.data;
    assert.ok(callId);
    assert.equal(approval.data.name, 'save_note');
    assert.deepEqual(approval.data.arguments, { title, content });
    expectStatus(await post(`/runs/${run.id}/approvals/${callId}`, { decision: 'approve' }), 200);

    const finalRun = await waitStatus(run, 'completed');
    const events = await history(run);
    assertReplay(events, finalRun);
    const saved = events.find((event) => event.eventType === 'tool.completed');
    assert.equal(saved?.data.call_id, callId);
    assert.ok(saved?.data.result.note_id);
    const reply = events.find((event) => event.eventType === 'message.completed');
    assert.equal(reply?.data.content, `已保存笔记「${title}」。\n\n${content}`);
  });

  await check('运行中取消，回放保留取消前的增量和终态', async () => {
    const run = await startRun(await createSession(), '缓慢回复 [[scenario:slow]]');
    await waitEvent(run, 'message.delta');
    expectStatus(await post(`/runs/${run.id}/cancel`, {}), 200);
    const finalRun = await waitStatus(run, 'cancelled');
    const events = await history(run);
    assertReplay(events, finalRun);
    const after = events[1].seq;
    assert.deepEqual(
      await history(run, after),
      events.filter((event) => event.seq > after),
    );
    assert.deepEqual(await history(run, finalRun.lastSeq), []);
  });

  await check('双实例共享票据与会话广播，同一 WS 订阅多个主题并从游标续传', async () => {
    const session = await createSession();
    const first = await startRun(session, '建立上游会话');
    await waitStatus(first, 'completed');
    const firstTicket = await ticket();
    const initial = await connect(firstTicket);
    initial.subscribe('session', `session:${session.id}`);
    const sessionAck = await initial.frame('session', (frame) => frame.type === 'subscribed');
    assert.equal(sessionAck.topic, `session:${session.id}`);
    initial.subscribe('historical', `run:${first.id}`);
    await initial.frame('historical', (frame) => terminal.has(frame.event));

    // 此时订阅已经建立在实例 B。创建请求送到实例 A。
    const second = await startRun(session, '等待决定 [[scenario:tool-approval]]');
    await initial.frame(
      'session',
      (frame) => frame.event === 'run.created' && frame.data.run_id === second.id,
    );
    initial.subscribe('active', `run:${second.id}`);
    const approval = await initial.frame(
      'active',
      (frame) => frame.event === 'tool.approval_required',
    );
    await initial.close();
    await assert.rejects(connect(firstTicket), /握手被拒绝/);
    expectStatus(
      await post(`/runs/${second.id}/approvals/${approval.data.call_id}`, { decision: 'approve' }),
      200,
    );

    const resumed = await connect(await ticket());
    resumed.subscribe('resume', `run:${second.id}`, approval.seq);
    const ack = await resumed.frame('resume', (frame) => frame.type === 'subscribed');
    assert.equal(ack.last_seq, approval.seq);
    await resumed.frame('resume', (frame) => frame.event === 'run.completed');
    const replay = await history(second, approval.seq);
    assert.deepEqual(
      resumed.events('resume').map(({ seq, event, data }) => ({ seq, event, data })),
      replay.map(({ seq, eventType, data }) => ({ seq, event: eventType, data })),
    );
  });

  await check('Rust 与 BFF 保护作用域和资源归属，WS 拒绝异源与越权订阅', async () => {
    const session = await createSession();
    const key = randomUUID();
    const input = '不向其他账号泄露的任务';
    const { run } = expectStatus(await create(session, input, key), 201);
    const ownPath = `/runs/${run.id}`;
    expectStatus(await request(ownPath, { token: '' }), 401);
    const writeDenied = await create(session, '只读凭据不能创建', randomUUID(), stack.readKey);
    expectStatus(writeDenied, 403);
    const sameTenantUser = stack.token({
      sub: '另一个主体',
      tenant_id: 'g2-demo',
      scope: 'runs:read runs:write approvals:write',
    });
    expectStatus(await request(ownPath, { token: sameTenantUser }), 404);
    expectStatus(await request(ownPath + '/events', { token: sameTenantUser }), 404);
    expectStatus(await post(ownPath + '/cancel', {}, sameTenantUser), 404);
    expectStatus(await create(session, input, key, sameTenantUser), 404);
    const otherSession = await createSession(sameTenantUser);
    const { run: otherRun } = expectStatus(
      await create(otherSession, input, key, sameTenantUser),
      201,
    );
    assert.notEqual(otherRun.id, run.id);

    await assert.rejects(connect(await ticket(), 'http://untrusted.example.test'), /握手被拒绝/);
    const other = await connect(await ticket(sameTenantUser));
    other.subscribe('foreign-run', `run:${run.id}`);
    other.subscribe('foreign-session', `session:${session.id}`);
    for (const id of ['foreign-run', 'foreign-session']) {
      const frame = await other.frame(id, (value) => value.type === 'error');
      assert.equal(frame.code, 'not_found');
      assert.deepEqual(other.events(id), []);
    }
    other.subscribe('own-run', `run:${otherRun.id}`);
    await other.frame('own-run', (frame) => frame.type === 'subscribed');
  });

  await check('模型流中断后历史保留失败，重新发起可完成', async () => {
    const session = await createSession();
    const failed = await startRun(session, '制造上游断流 [[scenario:stream-cut]]');
    const finalRun = await waitStatus(failed, 'failed');
    assertReplay(await history(failed), finalRun);
    const retry = await startRun(session, '重新发起运行');
    assert.notEqual(retry.id, failed.id);
    await waitStatus(retry, 'completed');
  });

  await check('Agent Core 重启后恢复终态并可以提交新任务', async () => {
    const session = await createSession();
    const interrupted = await startRun(
      session,
      '等待决定以保留未结束运行 [[scenario:tool-approval]]',
    );
    await waitStatus(interrupted, 'waiting_approval');
    await stack.restartAgent();
    const recovered = await waitStatus(interrupted, 'failed');
    const events = await history(interrupted);
    assertReplay(events, recovered);
    assert.equal(events.at(-1).data.error.code, 'server_restarted');
    const next = await startRun(session, '重启后的新运行');
    await waitStatus(next, 'completed');
  });
}

function escapeXml(value) {
  return String(value)
    .replace(/\p{Cc}/gu, (char) => ('\t\n\r'.includes(char) ? char : ''))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function writeReport() {
  const reportPath = process.env.WORKBENCH_JUNIT_PATH
    ? resolve(process.env.WORKBENCH_JUNIT_PATH)
    : join(await mkdtemp(join(tmpdir(), 'stage12-workbench-report-')), 'junit.xml');
  const failures = results.filter(({ failure }) => failure !== undefined).length;
  const seconds = results.reduce((sum, result) => sum + result.seconds, 0).toFixed(3);
  const cases = results.map(({ name, failure, seconds }) => {
    const details = failure === undefined ? '' : `<failure>${escapeXml(failure)}</failure>`;
    return `    <testcase classname="stage12.workbench" name="${escapeXml(name)}" time="${seconds.toFixed(3)}">${details}</testcase>`;
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites>',
    `  <testsuite name="Stage 12 Workbench" tests="${results.length}" failures="${failures}" time="${seconds}">`,
    ...cases,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, xml);
  console.log(`JUnit ${reportPath}`);
  console.log(`${results.length - failures}/${results.length} 项通过`);
  process.exitCode = failures === 0 && !signal.aborted ? 0 : 1;
}

try {
  if (
    await check('启动实际工作台服务和两个 Redis 实时网关实例', async () => {
      stack = await startStack(signal, { origin, distributed: true });
    })
  )
    await matrix();
} finally {
  try {
    await stack?.close();
  } catch (error) {
    results.push({ name: '关闭工作台服务', failure: String(error), seconds: 0 });
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  await writeReport();
}
