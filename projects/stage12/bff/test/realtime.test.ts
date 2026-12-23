import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Stage12RequestContext } from '@mll/contracts';
import { expect, onTestFinished, test } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { startFakeAgent } from '../../../../packages/lesson-kit/src/fake-agent/index.ts';
import { loadConfig } from '../../../realtime-gateway/node/src/config.ts';
import { createGateway } from '../../../realtime-gateway/node/src/gateway.ts';
import { createLogger } from '../../../realtime-gateway/node/src/logger.ts';
import type { ServerMessage } from '../../../realtime-gateway/node/src/protocol.ts';
import { KNOWLEDGE_MARKER } from '../src/knowledge-plan.ts';
import { createRealtimeBridge } from '../src/realtime.ts';

const ORIGIN = 'http://workbench.test';
const SECOND_ORIGIN = 'http://another-workbench.test';
const KEY = randomUUID();
const EDGE_TOKEN = randomUUID();

const context: Stage12RequestContext = {
  requestId: 'req-ticket',
  tenantId: 'tenant-one',
  subjectId: 'owner-one',
  scopes: ['runs:read'],
};

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

type TestOptions = Partial<Parameters<typeof createRealtimeBridge>[0]>;
type ResolvedTopic = Exclude<ReturnType<NonNullable<TestOptions['resolveTopic']>>, null>;

async function fixture(options: TestOptions = {}) {
  const owned = new Map<string, ResolvedTopic>();
  const checkedTopics = new Set<string>();
  const knowledgeQuestions = new Map<string, string>();
  const resolveTopic: NonNullable<TestOptions['resolveTopic']> = (identity, topic) => {
    checkedTopics.add(topic);
    return identity.tenantId === context.tenantId && identity.subjectId === context.subjectId
      ? (owned.get(topic) ?? null)
      : null;
  };
  const bridge = createRealtimeBridge({
    realtimeUrl: 'http://127.0.0.1:1',
    apiKey: KEY,
    allowedOrigins: [ORIGIN, SECOND_ORIGIN],
    verifyInternal: (request) => request.headers['x-edge-token'] === EDGE_TOKEN,
    resolveTopic,
    resolveSessionRun(identity, _sessionId, runId) {
      if (resolveTopic(identity, `run:${runId}`) === null) return null;
      return { question: knowledgeQuestions.get(runId) };
    },
    ...options,
  });
  const server = createServer();
  server.on('upgrade', bridge.handleUpgrade);
  const url = (await listen(server)).replace('http:', 'ws:');
  onTestFinished(async () => {
    bridge.close();
    await closeServer(server);
  });
  return { bridge, url, owned, checkedTopics, knowledgeQuestions };
}

async function realGateway() {
  const agent = await startFakeAgent({ apiKey: KEY });
  const logger = createLogger();
  logger.level = 'silent';
  const gateway = createGateway(
    loadConfig({ API_KEYS: KEY, UPSTREAM_URL: agent.url, UPSTREAM_IDLE_MS: '0' }),
    logger,
  );
  const url = await listen(gateway.server);
  onTestFinished(async () => {
    await gateway.close();
    await agent.close();
  });
  return { url, agent };
}

interface HandshakeError {
  ok: false;
  status: number;
  body: unknown;
}

function handshake(
  url: string,
  ticket: string,
  origin: string | string[] | null = ORIGIN,
  edgeToken: string = EDGE_TOKEN,
): Promise<{ ok: true; ws: WebSocket } | HandshakeError> {
  const headers = {
    'x-edge-token': edgeToken,
    'x-request-id': 'req-ws',
  };
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${url}/v1/ws?ticket=${ticket}`, {
      origin: typeof origin === 'string' ? origin : undefined,
      headers,
      handshakeTimeout: 2_000,
      finishRequest(request) {
        if (Array.isArray(origin)) request.setHeader('Origin', origin);
        request.end();
      },
    });
    ws.once('open', () => resolve({ ok: true, ws }));
    ws.once('error', reject);
    ws.on('unexpected-response', (_request, response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.once('end', () => {
        resolve({
          ok: false,
          status: response.statusCode ?? 0,
          body: JSON.parse(Buffer.concat(chunks).toString()) as unknown,
        });
        ws.terminate();
      });
    });
    onTestFinished(() => ws.terminate());
  });
}

async function browser(f: Awaited<ReturnType<typeof fixture>>, identity = context) {
  const { ticket } = await f.bridge.issueTicket(identity, ORIGIN);
  const result = await handshake(f.url, ticket);
  if (!result.ok) throw new Error(`握手失败 ${JSON.stringify(result)}`);
  const { ws } = result;
  const messages: ServerMessage[] = [];
  ws.on('message', (data) =>
    messages.push(JSON.parse((data as Buffer).toString()) as ServerMessage),
  );
  return {
    ws,
    messages,
    send(frame: object): void {
      ws.send(JSON.stringify(frame));
    },
    async wait(want: Partial<ServerMessage & { id: string }>): Promise<void> {
      await expect.poll(() => messages).toContainEqual(expect.objectContaining(want));
    },
    eventSeqs(id: string): number[] {
      return messages.flatMap((frame) =>
        frame.type === 'event' && frame.id === id ? [frame.seq] : [],
      );
    },
  };
}

test('短票与请求来源绑定，非法来源和无内部认证均不消耗短票，并发握手只能成功一次', async () => {
  const f = await fixture();
  await expect(f.bridge.issueTicket(context, 'http://untrusted.test')).rejects.toMatchObject({
    status: 403,
    code: 'forbidden',
  });
  await expect(f.bridge.issueTicket({ ...context, scopes: [] }, ORIGIN)).rejects.toMatchObject({
    status: 403,
  });
  const { ticket } = await f.bridge.issueTicket(context, ORIGIN);

  expect(await handshake(f.url, ticket, 'http://untrusted.test')).toMatchObject({
    status: 403,
    body: { error: { code: 'forbidden', requestId: 'req-ws', retryable: false } },
  });
  expect(await handshake(f.url, ticket, SECOND_ORIGIN)).toMatchObject({ status: 403 });
  expect(await handshake(f.url, ticket, [ORIGIN, ORIGIN])).toMatchObject({
    status: 400,
    body: { error: { code: 'invalid_request', requestId: 'req-ws' } },
  });
  expect(await handshake(f.url, ticket, ORIGIN, 'wrong-edge-token')).toMatchObject({ status: 401 });
  const attempts = await Promise.all([handshake(f.url, ticket), handshake(f.url, ticket)]);
  expect(attempts.map((item) => (item.ok ? 101 : item.status)).sort()).toEqual([101, 401]);
  expect(await handshake(f.url, ticket)).toMatchObject({
    status: 401,
    body: { error: { code: 'unauthorized', requestId: 'req-ws' } },
  });
});

test('原生客户端同时省略换票与握手来源时可以连接', async () => {
  const f = await fixture();
  const { ticket } = await f.bridge.issueTicket(context, undefined);
  expect(await handshake(f.url, ticket)).toMatchObject({ status: 403 });
  expect(await handshake(f.url, ticket, null)).toMatchObject({ ok: true });
});

test('过期短票无法升级', async () => {
  const f = await fixture({ ticketTtlMs: 1 });
  const { ticket } = await f.bridge.issueTicket(context, ORIGIN);
  await sleep(10);
  expect(await handshake(f.url, ticket)).toMatchObject({ status: 401 });
});

test('令牌到期后，已建立的连接以 4401 关闭，不能再订阅或收到内容', async () => {
  const gateway = await realGateway();
  const f = await fixture({ realtimeUrl: gateway.url });
  const run = gateway.agent.createRun('到期');
  run.start();
  f.owned.set(`run:${run.id}`, `run:${run.id}`);
  const credentialExpiresAt = Math.floor(Date.now() / 1000) + 2;
  const peer = await browser(f, { ...context, credentialExpiresAt });
  const closed = once(peer.ws, 'close');
  peer.send({ type: 'subscribe', id: 'live', topic: `run:${run.id}` });
  await peer.wait({ type: 'event', id: 'live', seq: 1 });

  const [code] = (await closed) as [number];
  expect(code).toBe(4401);
  expect(Date.now()).toBeGreaterThanOrEqual(credentialExpiresAt * 1000);
  await expect(
    f.bridge.issueTicket({ ...context, credentialExpiresAt }, ORIGIN),
  ).rejects.toMatchObject({
    status: 401,
    code: 'unauthorized',
  });
});

test('令牌到期时未使用的短票一并失效', async () => {
  const f = await fixture();
  const credentialExpiresAt = Math.floor(Date.now() / 1000) + 1;
  const { ticket, expires_at } = await f.bridge.issueTicket(
    { ...context, credentialExpiresAt },
    ORIGIN,
  );
  expect(Date.parse(expires_at)).toBe(credentialExpiresAt * 1000);
  await sleep(credentialExpiresAt * 1000 - Date.now() + 5);
  expect(await handshake(f.url, ticket)).toMatchObject({ status: 401 });
});

test('没有到期时间的凭据达到最长连接时间后也要重新换票', async () => {
  const f = await fixture({ maxConnectionMs: 50 });
  const peer = await browser(f);
  const [code] = (await once(peer.ws, 'close')) as [number];
  expect(code).toBe(4401);
});

test('一个用户的连接和短票有上限，不影响其他用户', async () => {
  const f = await fixture();
  for (let index = 0; index < 32; index++) await browser(f);
  const { ticket } = await f.bridge.issueTicket(context, ORIGIN);
  expect(await handshake(f.url, ticket)).toMatchObject({
    status: 429,
    body: { error: { code: 'rate_limited', retryable: true } },
  });
  for (let index = 1; index < 64; index++) await f.bridge.issueTicket(context, ORIGIN);
  await expect(f.bridge.issueTicket(context, ORIGIN)).rejects.toMatchObject({ status: 429 });
  await browser(f, { ...context, subjectId: 'colleague' });
});

test('每条订阅检查租户与主体权限，待映射订阅可以取消、复用编号并拒绝非零游标', async () => {
  const f = await fixture();
  f.owned.set('session:local-session', 'unmapped');
  f.owned.set('run:private-run', 'run:private-run');
  const otherTenant = await browser(f, { ...context, tenantId: 'tenant-two' });
  otherTenant.send({ type: 'subscribe', id: 'one', topic: 'session:local-session' });
  otherTenant.send({ type: 'subscribe', id: 'two', topic: 'run:private-run' });
  await otherTenant.wait({ type: 'error', id: 'one', code: 'not_found' });
  await otherTenant.wait({ type: 'error', id: 'two', code: 'not_found' });
  const otherSubject = await browser(f, { ...context, subjectId: 'owner-two' });
  otherSubject.send({ type: 'subscribe', id: 'three', topic: 'run:private-run' });
  await otherSubject.wait({ type: 'error', id: 'three', code: 'not_found' });

  const owner = await browser(f);
  owner.send({ type: 'subscribe', id: 'empty', topic: 'session:local-session', last_seq: 1 });
  await owner.wait({ type: 'error', id: 'empty', code: 'invalid_cursor' });
  owner.send({ type: 'subscribe', id: 'empty', topic: 'session:local-session' });
  owner.send({ type: 'subscribe', id: 'empty', topic: 'session:local-session' });
  owner.send({ type: 'unsubscribe', id: 'empty' });
  owner.send({ type: 'subscribe', id: 'empty', topic: 'session:local-session' });
  owner.send({ type: 'unsubscribe', id: 'empty' });
  await owner.wait({ type: 'unsubscribed', id: 'empty', reason: 'client', last_seq: 0 });
  await expect
    .poll(() => owner.messages.filter((message) => message.type === 'unsubscribed'))
    .toHaveLength(2);
  expect(owner.messages.map((message) => message.type)).toEqual([
    'error',
    'subscribed',
    'error',
    'unsubscribed',
    'subscribed',
    'unsubscribed',
  ]);
});

test('真实网关按本地会话映射补传首条运行，并在运行归属提交后逐序发通知', async () => {
  const { url, agent } = await realGateway();
  const f = await fixture({ realtimeUrl: url });
  const peer = await browser(f);

  f.owned.set('session:local-session', 'unmapped');
  peer.send({ type: 'subscribe', id: 'sessions', topic: 'session:local-session' });
  await peer.wait({
    type: 'subscribed',
    id: 'sessions',
    topic: 'session:local-session',
    last_seq: 0,
  });
  peer.send({ type: 'subscribe', id: 'cancelled', topic: 'session:local-session' });
  peer.send({ type: 'unsubscribe', id: 'cancelled' });
  await peer.wait({ type: 'unsubscribed', id: 'cancelled', reason: 'client', last_seq: 0 });
  expect(agent.requests).toHaveLength(0);

  const first = agent.createRun('第一条运行');
  first.start();
  first.complete('完成');
  f.owned.set('session:local-session', `session:${first.sessionId}`);
  f.owned.set(`run:${first.id}`, `run:${first.id}`);
  f.bridge.notifySessionMapped('local-session', first.id);
  await peer.wait({ type: 'event', id: 'sessions', event: 'run.created', seq: 1 });
  await peer.wait({ type: 'presence', id: 'sessions', count: 1 });

  const created = await fetch(`${url}/v1/runs`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: first.sessionId, input: '第二条运行' }),
  });
  expect(created.status).toBe(201);
  await created.text();
  const second = await agent.nextRun();
  await expect.poll(() => f.checkedTopics.has(`run:${second.id}`)).toBe(true);
  expect(peer.eventSeqs('sessions')).toEqual([1]);
  f.owned.set(`run:${second.id}`, `run:${second.id}`);
  f.bridge.notifySessionMapped('local-session', second.id);
  await peer.wait({
    type: 'event',
    id: 'sessions',
    event: 'run.created',
    seq: 2,
    data: { run_id: second.id, input: '第二条运行' },
  });
  peer.send({ type: 'subscribe', id: 'run', topic: `run:${second.id}` });
  await peer.wait({ type: 'subscribed', id: 'run' });
  expect(peer.eventSeqs('sessions')).toEqual([1, 2]);
  expect(
    peer.messages.filter((message) => message.type === 'subscribed' && message.id === 'sessions'),
  ).toHaveLength(1);
  expect(peer.eventSeqs('cancelled')).toEqual([]);
});

test.each(['会话消息接口暂时失败', '上游幂等重放'])(
  '实际网关漏发 run.created 后按原游标补齐，保持原订阅和在线人数（%s）',
  async (reason) => {
    const { url, agent } = await realGateway();
    const f = await fixture({ realtimeUrl: url });
    const peer = await browser(f);
    const first = agent.createRun('第一条');
    first.start();
    first.complete('完成');
    f.owned.set('session:local-session', `session:${first.sessionId}`);
    f.owned.set(`run:${first.id}`, `run:${first.id}`);
    peer.send({ type: 'subscribe', id: 'session', topic: 'session:local-session', last_seq: 1 });
    await peer.wait({ type: 'presence', id: 'session', count: 1 });

    const startRun = (target: string) =>
      fetch(`${target}/v1/runs`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${KEY}`,
          'content-type': 'application/json',
          'idempotency-key': 'repair-replay',
        },
        body: JSON.stringify({ session_id: first.sessionId, input: '第二条' }),
      });
    if (reason === '会话消息接口暂时失败') {
      // 第一次阻止网关广播，第二次检验补查失败后能够继续重试。
      agent.respondNext('messages', { status: 503, times: 2 });
    } else {
      const original = await startRun(agent.url);
      expect(original.status).toBe(201);
      await original.text();
    }
    const response = await startRun(url);
    expect(response.status).toBe(reason === '上游幂等重放' ? 200 : 201);
    await response.text();
    const second = await agent.nextRun();
    expect(peer.eventSeqs('session')).toEqual([]);

    f.owned.set(`run:${second.id}`, `run:${second.id}`);
    f.bridge.notifySessionMapped('local-session', second.id);
    await peer.wait({
      type: 'event',
      id: 'session',
      seq: 2,
      data: { run_id: second.id, input: '第二条' },
    });

    peer.send({ type: 'subscribe', id: 'run', topic: `run:${second.id}` });
    await peer.wait({ type: 'subscribed', id: 'run' });
    second.start();
    await peer.wait({ type: 'event', id: 'run', seq: 1 });
    expect(peer.eventSeqs('session')).toEqual([2]);
    expect(
      peer.messages.filter((message) => message.type === 'subscribed' && message.id === 'session'),
    ).toHaveLength(1);
    expect(
      peer.messages.filter((message) => message.type === 'presence' && message.id === 'session'),
    ).toEqual([{ type: 'presence', id: 'session', count: 1 }]);
    peer.send({ type: 'unsubscribe', id: 'session' });
    await peer.wait({ type: 'unsubscribed', id: 'session', reason: 'client', last_seq: 2 });
  },
);

test('浏览器断开清理上游资源，以新短票和最后收到的游标续传', async () => {
  const { url, agent } = await realGateway();
  const f = await fixture({ realtimeUrl: url });
  const run = agent.createRun('续传');
  const topic = `run:${run.id}` as const;
  f.owned.set(topic, topic);

  const peer = await browser(f);
  peer.send({ type: 'subscribe', id: 'run', topic });
  await peer.wait({ type: 'subscribed', id: 'run' });
  run.start();
  run.delta('已收到');
  await peer.wait({ type: 'event', id: 'run', seq: 2 });
  peer.ws.close();
  await expect.poll(() => agent.openConnections()).toBe(0);

  run.delta('断线期间');
  const resumed = await browser(f);
  resumed.send({ type: 'subscribe', id: 'run', topic, last_seq: 2 });
  await resumed.wait({ type: 'subscribed', id: 'run', last_seq: 2 });
  await resumed.wait({ type: 'event', id: 'run', seq: 3 });
  run.delta('恢复以后');
  await resumed.wait({ type: 'event', id: 'run', seq: 4 });
  expect(resumed.eventSeqs('run')).toEqual([3, 4]);
  resumed.send({ type: 'unsubscribe', id: 'run' });
  await resumed.wait({ type: 'unsubscribed', id: 'run', reason: 'client', last_seq: 4 });
  await expect.poll(() => agent.openConnections()).toBe(0);
});

test('客户端在上游换票期间关闭会取消请求', async () => {
  let requestAborted = false;
  let receivingTicket = false;
  const stalled = createServer((_req, response) => {
    receivingTicket = true;
    response.once('close', () => {
      requestAborted = true;
    });
  });
  const f = await fixture({ realtimeUrl: await listen(stalled) });
  onTestFinished(() => closeServer(stalled));
  f.owned.set('run:pending', 'run:pending');
  const peer = await browser(f);
  peer.send({ type: 'subscribe', id: 'pending', topic: 'run:pending' });
  await expect.poll(() => receivingTicket).toBe(true);
  peer.ws.close();
  await expect.poll(() => requestAborted).toBe(true);
});

test('真实 WS 慢客户端达到积压限制后清理，其他连接仍可收发', async () => {
  const source = new WebSocketServer({ noServer: true });
  const gateway = createServer((_request, response) => {
    response
      .writeHead(201, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ticket: 'upstream-short-ticket' }));
  });
  gateway.on('upgrade', (req, socket, head) =>
    source.handleUpgrade(req, socket, head, (ws) => {
      source.emit('connection', ws, req);
    }),
  );
  let floodTarget: WebSocket | undefined;
  source.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('message', (data) => {
      const { id, topic } = JSON.parse((data as Buffer).toString()) as {
        id: string;
        topic: string;
      };
      ws.send(JSON.stringify({ type: 'subscribed', id, topic, last_seq: 0 }));
      if (topic === 'run:slow') floodTarget = ws;
    });
  });
  const f = await fixture({
    realtimeUrl: await listen(gateway),
    maxBufferedBytes: 16 * 1024,
    slowClientTimeoutMs: 100,
  });
  onTestFinished(async () => {
    for (const ws of source.clients) ws.terminate();
    source.close();
    await closeServer(gateway);
  });
  f.owned.set('run:slow', 'run:slow');
  f.owned.set('run:fast', 'run:fast');
  const slow = await browser(f);
  const fast = await browser(f);

  slow.send({ type: 'subscribe', id: 'slow', topic: 'run:slow' });
  await slow.wait({ type: 'subscribed', id: 'slow' });
  slow.ws.pause();
  if (floodTarget === undefined) throw new Error('没有收到上游订阅');
  const payload = 'a'.repeat(32 * 1024);
  const flood = floodTarget;
  for (let seq = 1; seq <= 320; seq++) {
    flood.send(
      JSON.stringify({
        type: 'event',
        id: 'sub-1',
        seq,
        event: 'test.payload',
        at: new Date().toISOString(),
        data: { payload },
      }),
    );
  }

  fast.send({ type: 'subscribe', id: 'fast', topic: 'run:fast' });
  await fast.wait({ type: 'subscribed', id: 'fast' });
  await expect.poll(() => flood.readyState).toBe(WebSocket.CLOSED);
  fast.send({ type: 'ping' });
  await fast.wait({ type: 'pong' });
  slow.ws.resume();
}, 10_000);

test('知识会话 run.created 实时和重新订阅都返回问题文本', async () => {
  const { url, agent } = await realGateway();
  const f = await fixture({ realtimeUrl: url });
  const peer = await browser(f);
  f.owned.set('session:local-session', 'unmapped');
  peer.send({ type: 'subscribe', id: 'live', topic: 'session:local-session' });
  await peer.wait({ type: 'subscribed', id: 'live' });

  const run = agent.createRun(`${KNOWLEDGE_MARKER} dGVzdA`);
  const question = '今晚住宿每晚多少？';
  f.owned.set('session:local-session', `session:${run.sessionId}`);
  f.owned.set(`run:${run.id}`, `run:${run.id}`);
  f.knowledgeQuestions.set(run.id, question);
  f.bridge.notifySessionMapped('local-session', run.id);

  const event = {
    type: 'event' as const,
    event: 'run.created',
    seq: 1,
    data: { run_id: run.id, input: question },
  };
  await peer.wait({ ...event, id: 'live' });
  const recovered = await browser(f);
  recovered.send({
    type: 'subscribe',
    id: 'recovered',
    topic: 'session:local-session',
    last_seq: 0,
  });
  await recovered.wait({ ...event, id: 'recovered' });
});
