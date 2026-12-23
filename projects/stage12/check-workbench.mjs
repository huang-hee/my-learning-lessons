import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { enterpriseMatrix } from './check-enterprise-workbench.mjs';
import { projectWorkbenchMatrix } from './check-project-workbench.mjs';
import { taskMatrix } from './check-task-workbench.mjs';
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
const evidencePath = process.env.WORKBENCH_EVIDENCE_PATH;
const flows = {};
const publicRequests = [];
const sampleCounts = new Map();
const recordEvidence = evidencePath ? (flow, evidence) => (flows[flow] = evidence) : undefined;
const publicRoutes = [
  [/^\/knowledge\/documents$/, '/v1/knowledge/documents'],
  [/^\/knowledge\/documents\/[^/]+$/, '/v1/knowledge/documents/{sourceId}'],
  [/^\/knowledge\/search$/, '/v1/knowledge/search'],
  [/^\/tasks$/, '/v1/tasks'],
  [/^\/tasks\/[^/]+\/decision$/, '/v1/tasks/{runId}/decision'],
  [/^\/tasks\/[^/]+\/retry$/, '/v1/tasks/{runId}/retry'],
  [/^\/tasks\/[^/]+\/events$/, '/v1/tasks/{runId}/events'],
  [/^\/enterprise$/, '/v1/enterprise'],
  [/^\/enterprise\/receipts$/, '/v1/enterprise/receipts'],
  [/^\/enterprise\/receipts\/[^/]+\/replay$/, '/v1/enterprise/receipts/{eventId}/replay'],
  [/^\/desktop\/notes$/, '/v1/desktop/notes'],
];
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
  const started = performance.now();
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
  const result = { status: response.status, body: await response.json() };
  if (evidencePath) {
    const route = publicRoutes.find(([pattern]) => pattern.test(path.split('?')[0]))?.[1];
    if (route) {
      const bucket = `${method} ${route} ${response.ok ? 'ok' : 'error'}`;
      const count = sampleCounts.get(bucket) ?? 0;
      if (count < 2) {
        sampleCounts.set(bucket, count + 1);
        publicRequests.push({
          method,
          route,
          status: response.status,
          elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
          requestId: response.headers.get('x-request-id'),
        });
      }
    }
  }
  return result;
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

async function workspaceIdFor(token) {
  const { workspaces } = await get('/workspaces', token);
  assert.ok(workspaces[0]?.id);
  return workspaces[0].id;
}

async function createSession(token) {
  const workspaceId = await workspaceIdFor(token);
  const { session } = expectStatus(
    await post(
      '/sessions',
      {
        workspaceId,
        title: '工作台联调',
      },
      token,
    ),
    201,
  );
  assert.equal(session.workspaceId, workspaceId);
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

async function waitFor(label, poll, failureState = () => '', timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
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

async function ticket(token, headers) {
  const { ticket: value, expires_at } = expectStatus(
    await post('/tickets', {}, token, headers),
    201,
  );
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
  let closeCode;
  socket.addEventListener(
    'close',
    (event) => {
      closeCode = event.code;
      sockets.delete(socket);
    },
    { once: true },
  );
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
    closed: () => waitFor('WS 被服务端关闭', () => closeCode),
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

  await check('同租户其他成员不能审批，审批仍由运行的主人完成', async () => {
    const run = await startRun(await createSession(), '等待本人决定 [[scenario:tool-approval]]');
    const approval = await waitEvent(run, 'tool.approval_required');
    await waitStatus(run, 'waiting_approval');
    const path = `/runs/${run.id}/approvals/${approval.data.call_id}`;
    const sameTenantUser = stack.token({
      sub: '另一个主体',
      tenant_id: 'g2-demo',
      scope: 'runs:read runs:write approvals:write',
    });
    expectStatus(await post(path, { decision: 'approve' }, sameTenantUser), 404);
    assert.equal((await get(`/runs/${run.id}`)).run.status, 'waiting_approval');
    assert.deepEqual(notesForRun(run), []);
    expectStatus(await post(path, { decision: 'reject' }), 200);
    await waitStatus(run, 'completed');
  });

  await check('令牌中途过期后实时连接被关闭，之后不能再换票和订阅', async () => {
    const claims = { sub: '短期凭据账号', tenant_id: 'g2-demo', scope: 'runs:read runs:write' };
    const exp = Math.floor(Date.now() / 1000) + 5;
    const short = stack.token({ ...claims, exp });
    const session = await createSession(short);
    const live = await connect(await ticket(short));
    live.subscribe('session', `session:${session.id}`);
    await live.frame('session', (frame) => frame.type === 'subscribed');

    assert.equal(await live.closed(), 4401);
    assert.ok(Date.now() >= exp * 1000);
    expectStatus(await post('/tickets', {}, short), 401);

    // 过期前没有订阅过的运行，用续签的令牌重新连接后能补齐。
    const renewed = stack.token(claims);
    const { run } = expectStatus(await create(session, '续签后的运行', randomUUID(), renewed), 201);
    const resumed = await connect(await ticket(renewed));
    resumed.subscribe('run', `run:${run.id}`);
    await resumed.frame('run', (frame) => frame.event === 'run.completed');
  });

  await check('一个成员占满工作区数量后，同租户其他成员仍能创建', async () => {
    const member = () =>
      stack.token({
        sub: randomUUID(),
        tenant_id: 'g2-demo',
        scope: 'runs:read runs:write',
      });
    const heavy = member();
    await workspaceIdFor(heavy);
    let created = 1;
    let refused;
    while (!refused && created < 50) {
      const response = await post('/workspaces', { name: `工作区 ${created}` }, heavy);
      if (response.status === 201) created += 1;
      else refused = response;
    }
    const { error } = expectStatus(refused, 409);
    assert.deepEqual(error.details, {
      reason: 'quota_exceeded',
      resource: error.details.resource,
      limit: created,
    });
    assert.equal(error.retryable, false);
    assert.equal((await get('/workspaces', heavy)).workspaces.length, created);
    expectStatus(await post('/workspaces', { name: '新的工作区' }, member()), 201);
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

const knowledgeDocuments = '/knowledge/documents';
const knowledgeTitle = '差旅费用工作台联调资料';
const knowledgeQuestion = '上海住宿每晚上限是多少？';
const knowledgeScope = 'runs:read runs:write approvals:write';
const withWorkspace = (path, workspaceId) => `${path}?workspaceId=${workspaceId}`;
const sourcePath = (sourceId) => `${knowledgeDocuments}/${sourceId}`;
const sourceText = (amount) =>
  `📎 内部资料备忘。\n\n第 4.2 条 上海住宿每晚上限 ${amount} 元。超出部分须补充说明。\n`;

async function knowledgeIdentity() {
  const claims = { sub: randomUUID(), tenant_id: 'knowledge-workbench' };
  const token = stack.token({ ...claims, scope: knowledgeScope });
  return { claims, token, workspaceId: await workspaceIdFor(token) };
}

async function importKnowledge({ workspaceId, token }, text) {
  return expectStatus(
    await post(knowledgeDocuments, { workspaceId, title: knowledgeTitle, text }, token),
    201,
  ).document;
}

async function searchKnowledge({ workspaceId, token }, question = knowledgeQuestion) {
  return expectStatus(await post('/knowledge/search', { workspaceId, question }, token), 200);
}

async function previewKnowledge({ workspaceId, token }, answerId, title) {
  return expectStatus(await post('/knowledge/plans', { workspaceId, answerId, title }, token), 200)
    .plan;
}

function createKnowledgeRun(session, token, answerId, title, key = randomUUID()) {
  return post('/runs', { sessionId: session.id, knowledge: { answerId, title } }, token, {
    'idempotency-key': key,
  });
}

function assertGrounded(answer, document, amount) {
  assert.equal(answer.status, 'answered');
  assert.ok(answer.answerId);
  assert.equal(answer.question, knowledgeQuestion);
  assert.ok(answer.answer.includes(String(amount)));
  assert.ok(answer.citations.some(({ quote }) => quote.includes(`${amount} 元`)));
  const text = sourceText(amount);
  const characters = Array.from(text);
  for (const citation of answer.citations) {
    assert.equal(citation.sourceId, document.sourceId);
    assert.equal(citation.title, document.title);
    assert.equal(citation.version, document.activeVersion);
    assert.ok(citation.chunkId);
    assert.ok(Number.isInteger(citation.start) && citation.start >= 0);
    assert.ok(Number.isInteger(citation.end) && citation.end > citation.start);
    assert.ok(citation.end <= characters.length);
    assert.equal(characters.slice(citation.start, citation.end).join(''), citation.quote);
  }
}

function notesForRun(run) {
  const db = new DatabaseSync(stack.agentDbPath, { readOnly: true });
  try {
    return db.prepare('SELECT id, title, content FROM notes WHERE run_id = ?').all(run.id);
  } finally {
    db.close();
  }
}

async function knowledgeMatrix() {
  await check('知识库导入后按 Unicode 范围回读引用，无证据时拒答', async () => {
    const account = await knowledgeIdentity();
    const text = sourceText(731);
    const document = await importKnowledge(account, text);
    assert.equal(document.activeVersion, 1);
    assert.equal(document.title, knowledgeTitle);
    assert.equal(document.versions.length, 1);
    assert.deepEqual(await importKnowledge(account, text), document);
    const { token, workspaceId } = account;
    expectStatus(
      await post(knowledgeDocuments, { workspaceId, title: knowledgeTitle, text: '' }, token),
      400,
    );
    const listed = await get(withWorkspace(knowledgeDocuments, workspaceId), token);
    assert.deepEqual(listed, { documents: [document], canWrite: true });
    const reference = withWorkspace(sourcePath(document.sourceId), workspaceId);
    assert.deepEqual(await get(reference + '&version=1', token), {
      sourceId: document.sourceId,
      title: knowledgeTitle,
      version: 1,
      text,
    });
    expectStatus(await request(reference, { token }), 400);
    const answer = await searchKnowledge(account);
    assertGrounded(answer, document, 731);
    const citation = answer.citations.find(({ quote }) => quote.includes('731 元'));
    assert.ok(citation.start > 0);
    assert.notEqual(text.slice(citation.start, citation.end), citation.quote);
    const refusal = await searchKnowledge(account, '深圳租车每天限额是多少？');
    assert.equal(refusal.status, 'refused');
    assert.equal(refusal.answerId, null);
    assert.deepEqual(refusal.citations, []);
    recordEvidence?.('knowledge', {
      workspaceId,
      sourceId: document.sourceId,
      version: document.activeVersion,
      answerId: answer.answerId,
      status: answer.status,
      citations: answer.citations.map(({ chunkId, sourceId, version, start, end }) => ({
        chunkId,
        sourceId,
        version,
        start,
        end,
      })),
      refusal: {
        status: refusal.status,
        answerId: refusal.answerId,
        citationCount: refusal.citations.length,
      },
    });
  });

  await check('知识库拒答无证据问题，计划只能使用服务端保存的回答', async () => {
    const account = await knowledgeIdentity();
    await importKnowledge(account, sourceText(731));
    const question = '深圳租车每天限额是多少？';
    const refusal = await searchKnowledge(account, question);
    assert.equal(refusal.status, 'refused');
    assert.equal(refusal.question, question);
    assert.equal(refusal.answerId, null);
    assert.deepEqual(refusal.citations, []);
    const { token, workspaceId } = account;
    const title = '生成笔记';
    const planPath = '/knowledge/plans';
    expectStatus(
      await post(planPath, { workspaceId, answerId: refusal.answerId, title }, token),
      400,
    );
    const missingAnswerId = randomUUID();
    expectStatus(
      await post(planPath, { workspaceId, answerId: missingAnswerId, title }, token),
      404,
    );
    const answer = await searchKnowledge(account);
    const plan = { workspaceId, answerId: answer.answerId, title };
    expectStatus(await post(planPath, { ...plan, citations: [] }, token), 400);
    expectStatus(await post(planPath, { ...plan, content: '自行填写的笔记正文' }, token), 400);

    const session = await createSession(token);
    expectStatus(await createKnowledgeRun(session, token, missingAnswerId, title), 404);
    expectStatus(await create(session, '[[scenario:knowledge-note]]', randomUUID(), token), 400);
    assert.deepEqual((await get(`/runs?sessionId=${session.id}`, token)).runs, []);
  });

  await check('知识库按权限、租户、主体和工作区隔离文档与计划', async () => {
    const account = await knowledgeIdentity();
    const { claims, workspaceId } = account;
    const { sourceId } = await importKnowledge(account, sourceText(731));
    const { answerId } = await searchKnowledge(account);
    assert.ok(answerId);
    const docs = withWorkspace(knowledgeDocuments, workspaceId);
    const document = withWorkspace(sourcePath(sourceId), workspaceId) + '&version=1';
    const rollback = sourcePath(sourceId) + '/rollback';
    const readOnly = stack.token({ ...claims, scope: 'runs:read' });
    const writeOnly = stack.token({ ...claims, scope: 'runs:write' });
    const title = '核对权限';
    const plan = { workspaceId, answerId, title };
    assert.equal((await get(docs, readOnly)).canWrite, false);
    assert.equal((await get(document, readOnly)).sourceId, sourceId);
    expectStatus(await post('/knowledge/plans', plan, readOnly), 200);
    expectStatus(
      await post(knowledgeDocuments, { workspaceId, title, text: '其他内容' }, readOnly),
      403,
    );
    expectStatus(await post(rollback, { workspaceId, version: 1 }, readOnly), 403);
    const session = await createSession(account.token);
    expectStatus(await createKnowledgeRun(session, readOnly, answerId, title), 403);
    expectStatus(await createKnowledgeRun(session, writeOnly, answerId, title), 403);

    for (const identity of [
      { ...claims, sub: randomUUID() },
      { ...claims, tenant_id: randomUUID() },
    ]) {
      const token = stack.token({ ...identity, scope: knowledgeScope });
      const foreignWorkspace = await workspaceIdFor(token);
      expectStatus(await request(docs, { token }), 404);
      expectStatus(await request(document, { token }), 404);
      expectStatus(await post(rollback, { workspaceId, version: 1 }, token), 404);
      expectStatus(
        await post(knowledgeDocuments, { workspaceId, title, text: '其他内容' }, token),
        404,
      );
      expectStatus(await post('/knowledge/plans', plan, token), 404);
      expectStatus(
        await post('/knowledge/plans', { ...plan, workspaceId: foreignWorkspace }, token),
        404,
      );
      assert.equal(
        (await searchKnowledge({ token, workspaceId: foreignWorkspace })).status,
        'refused',
      );
    }
    const { documents } = await get(docs, account.token);
    assert.deepEqual(
      documents.map(({ sourceId: id, activeVersion }) => [id, activeVersion]),
      [[sourceId, 1]],
    );
  });

  await check('知识库更新和回滚切换生效版本，历史计划继续使用原版引用', async () => {
    const account = await knowledgeIdentity();
    const original = await importKnowledge(account, sourceText(731));
    const firstAnswer = await searchKnowledge(account);
    assertGrounded(firstAnswer, original, 731);
    const title = '核对历史政策';
    const firstPlan = await previewKnowledge(account, firstAnswer.answerId, title);
    const updated = await importKnowledge(account, sourceText(849));
    assert.equal(updated.sourceId, original.sourceId);
    assert.equal(updated.activeVersion, 2);
    assert.deepEqual(updated.versions.map(({ version }) => version).sort(), [1, 2]);
    const secondAnswer = await searchKnowledge(account);
    assertGrounded(secondAnswer, updated, 849);
    const secondPlan = await previewKnowledge(account, secondAnswer.answerId, title);

    const { token, workspaceId } = account;
    const source = sourcePath(updated.sourceId);
    const reference = withWorkspace(source, workspaceId);
    assert.equal((await get(reference + '&version=1', token)).text, sourceText(731));
    const { document: restored } = expectStatus(
      await post(`${source}/rollback`, { workspaceId, version: 1 }, token),
      200,
    );
    assert.equal(restored.activeVersion, 1);
    assert.deepEqual(restored.versions, updated.versions);
    assertGrounded(await searchKnowledge(account), restored, 731);
    assert.equal((await get(reference + '&version=2', token)).text, sourceText(849));
    assert.deepEqual(await previewKnowledge(account, firstAnswer.answerId, title), firstPlan);
    assert.deepEqual(await previewKnowledge(account, secondAnswer.answerId, title), secondPlan);
  });

  for (const decision of ['approve', 'reject']) {
    const name = decision === 'approve' ? '批准后只入库一次' : '拒绝后没有笔记入库';
    await check(`知识计划编辑标题后提交真实审批，${name}，运行历史保留引用`, async () => {
      const session = await createSession();
      const token = stack.demoKey;
      const account = { workspaceId: session.workspaceId, token };
      const original = await importKnowledge(account, sourceText(731));
      const amount = decision === 'approve' ? 849 : 731;
      const document =
        amount === 731 ? original : await importKnowledge(account, sourceText(amount));
      const answer = await searchKnowledge(account);
      assertGrounded(answer, document, amount);
      const { answerId } = answer;
      const preview = await previewKnowledge(account, answerId, '原始标题');
      assert.equal(preview.answerId, answerId);
      assert.equal(preview.tool, 'save_note');
      assert.equal(preview.arguments.title, '原始标题');
      assert.ok(preview.arguments.content.includes(answer.answer));
      assert.deepEqual(preview.citations, answer.citations);

      const title = '编辑后的上海住宿笔记';
      const expectedPlan = { ...preview, arguments: { ...preview.arguments, title } };
      const key = randomUUID();
      const responses = await Promise.all([
        createKnowledgeRun(session, token, answerId, title, key),
        createKnowledgeRun(session, token, answerId, title, key),
      ]);
      assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
      const [{ body: first }, { body: second }] = responses;
      const { run } = first;
      assert.equal(run.id, second.run.id);
      assert.equal(run.input, knowledgeQuestion);
      assert.deepEqual(run.knowledgePlan, expectedPlan);
      expectStatus(await createKnowledgeRun(session, token, answerId, '改用其他标题', key), 409);

      const live = await connect(await ticket());
      live.subscribe('knowledge-run', `run:${run.id}`);
      const approval = await live.frame(
        'knowledge-run',
        (frame) => frame.event === 'tool.approval_required',
      );
      await waitStatus(run, 'waiting_approval');
      const { call_id: callId } = approval.data;
      assert.ok(callId);
      assert.equal(approval.data.name, 'save_note');
      assert.deepEqual(approval.data.arguments, expectedPlan.arguments);
      assert.deepEqual(notesForRun(run), []);

      if (decision === 'approve') {
        expectStatus(
          await post(`${sourcePath(document.sourceId)}/rollback`, {
            workspaceId: session.workspaceId,
            version: original.activeVersion,
          }),
          200,
        );
      }
      expectStatus(await post(`/runs/${run.id}/approvals/${callId}`, { decision }), 200);
      await live.frame('knowledge-run', (frame) => frame.event === 'run.completed');
      const finalRun = await waitStatus(run, 'completed');
      const events = await history(run);
      assertReplay(events, finalRun);
      assert.deepEqual(finalRun.knowledgePlan, expectedPlan);
      assert.deepEqual(events.find((event) => event.seq === approval.seq)?.data, approval.data);
      const resolved = events.find((event) => event.eventType === 'tool.approval_resolved');
      assert.equal(resolved?.data.call_id, callId);
      assert.equal(resolved?.data.decision, decision);
      const saved = events.find((event) => event.eventType === 'tool.completed');
      if (decision === 'approve') {
        assert.equal(saved?.data.call_id, callId);
        assert.ok(saved.data.result.note_id);
        assert.deepEqual(
          notesForRun(run).map((note) => ({ ...note })),
          [{ id: saved.data.result.note_id, ...expectedPlan.arguments }],
        );
        const [citation] = finalRun.knowledgePlan.citations;
        const reference = withWorkspace(sourcePath(citation.sourceId), session.workspaceId);
        assert.equal(
          (await get(reference + `&version=${citation.version}`)).text,
          sourceText(amount),
        );
      } else {
        assert.equal(saved, undefined);
        assert.deepEqual(notesForRun(run), []);
        const rejected = events.find((event) => event.eventType === 'tool.failed');
        assert.equal(rejected?.data.call_id, callId);
      }
      const { runs } = await get(`/runs?sessionId=${session.id}`);
      assert.deepEqual(runs, [finalRun]);
    });
  }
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

async function writeEvidence() {
  const path = resolve(evidencePath);
  const failed = results.filter(({ failure }) => failure !== undefined).length;
  const evidence = {
    schemaVersion: 1,
    result: failed === 0 && !signal.aborted ? 'passed' : 'failed',
    checks: { passed: results.length - failed, failed },
    flows,
    publicRequests,
  };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`工作台证据 ${path}`);
}

try {
  if (
    await check(
      '启动工作台、Python 知识服务、Go 执行器、Java 企业连接器和两个 Redis 实时网关实例',
      async () => {
        stack = await startStack(signal, { origin, distributed: true });
      },
    )
  ) {
    await matrix();
    await knowledgeMatrix();
    await taskMatrix({
      check,
      request,
      waitFor,
      workspaceIdFor,
      createSession,
      stack,
      signal,
      recordEvidence,
    });
    await enterpriseMatrix({
      check,
      request,
      waitFor,
      workspaceIdFor,
      stack,
      origin,
      signal,
      recordEvidence,
    });
    await projectWorkbenchMatrix({
      check,
      request,
      expectStatus,
      waitFor,
      stack,
      ticket,
      connect,
      notesForRun,
      signal,
    });
  }
} finally {
  try {
    await stack?.close();
  } catch (error) {
    results.push({ name: '关闭工作台服务', failure: String(error), seconds: 0 });
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  await writeReport();
  if (evidencePath) await writeEvidence();
}
