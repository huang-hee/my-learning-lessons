import type {
  Stage12EnterpriseOverview,
  Stage12EnterpriseWebhookRequest,
  Stage12ErrorResponse,
  Stage12RequestContext,
  Stage12Task,
} from '@mll/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentClient } from '../src/agent.ts';
import { createBffApp } from '../src/app.ts';
import { enterpriseSample, type EnterpriseReceipt } from '../src/enterprise-protocol.ts';
import { createEnterpriseApi } from '../src/enterprise.ts';
import { Store } from '../src/store.ts';

const edgeToken = 'test-edge-token';
const enterpriseToken = 'test-enterprise-token';
const date = '2026-02-01T00:00:00Z';
const identity: Stage12RequestContext = {
  requestId: 'request-origin',
  tenantId: 'tenant-first',
  subjectId: 'subject-first',
  scopes: ['runs:read', 'runs:write', 'approvals:write'],
};
const connector = { name: '华东审批中心', connectedAt: date };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const agent = {
  createRun: vi.fn<AgentClient['createRun']>(),
  getRun: vi.fn<AgentClient['getRun']>(),
  cancelRun: vi.fn<AgentClient['cancelRun']>(),
  decideApproval: vi.fn<AgentClient['decideApproval']>(),
  readEvents: vi.fn<AgentClient['readEvents']>(),
};

function encodeContext(context: Stage12RequestContext): string {
  return Buffer.from(JSON.stringify(context)).toString('base64url');
}

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('测试服务未启动');
  return `http://127.0.0.1:${bound.port}`;
}

async function fakeEnterprise(
  handler: (request: { url: string; method: string; body: unknown }) => {
    status: number;
    body: object;
  },
) {
  const server = createServer((request, response) => {
    expect(request.headers['x-enterprise-token']).toBe(enterpriseToken);
    expect(request.headers['x-edge-context']).toBe(encodeContext(identity));
    expect(request.headers['x-edge-token']).toBeUndefined();
    if (request.method === 'POST')
      expect(request.headers['idempotency-key']).toBe('key with spaces');
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      const text = Buffer.concat(parts).toString('utf8');
      const reply = handler({
        url: request.url ?? '/',
        method: request.method ?? '',
        body: text === '' ? undefined : (JSON.parse(text) as unknown),
      });
      response.writeHead(reply.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply.body));
    });
  });
  const url = await listen(server);
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return createEnterpriseApi({ url, internalToken: enterpriseToken });
}

async function fixture(enterprise?: Awaited<ReturnType<typeof fakeEnterprise>>, path?: string) {
  const bff = createBffApp({
    databasePath: path ?? ':memory:',
    apiKey: 'test-upstream-key',
    realtimeUrl: 'http://127.0.0.1:9',
    allowedOrigins: [],
    internalToken: edgeToken,
    enterprise,
    agent,
  });
  const url = await listen(bff.server);
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await bff.close();
  }
  cleanups.push(close);
  function request(
    route: string,
    {
      context = identity,
      body,
      key,
    }: { context?: Stage12RequestContext; body?: object; key?: string } = {},
  ) {
    const headers: Record<string, string> = {
      'x-edge-token': edgeToken,
      'x-edge-context': encodeContext(context),
    };
    if (key !== undefined) headers['idempotency-key'] = key;
    return fetch(new URL(route, url), {
      headers,
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  const response = await request('/v1/workspaces');
  const { workspaces } = (await response.json()) as { workspaces: [{ id: string }] };
  const workspaceId = workspaces[0].id;
  return {
    close,
    request,
    workspaceId,
    async overview() {
      const response = await request(`/v1/enterprise?workspaceId=${workspaceId}`);
      expect(response.status).toBe(200);
      return (await response.json()) as Stage12EnterpriseOverview;
    },
    webhook(body: object, requestId: string, headers?: Record<string, string>) {
      return fetch(new URL('/v1/webhooks/enterprise', url), {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {
          'content-type': 'application/json',
          'x-edge-token': edgeToken,
          'x-enterprise-verified': '1',
          'x-request-id': requestId,
          ...headers,
        },
      });
    },
  };
}

function receipt(
  workspaceId: string,
  overrides: Partial<EnterpriseReceipt> = {},
): EnterpriseReceipt {
  return {
    eventId: 'event-1',
    workspaceId,
    runId: null,
    ...enterpriseSample,
    externalId: 'INC-123',
    customerId: 'CRM-042',
    decision: 'APPROVED',
    scenario: 'normal',
    traceId: '1234567890abcdef1234567890abcdef',
    createdAt: date,
    deliveries: [
      {
        deliveryId: 'first-delivery',
        round: 1,
        requestId: identity.requestId,
        status: 'pending',
        createdAt: date,
        attempts: [],
      },
    ],
    ...overrides,
  };
}

function webhook(receipt: EnterpriseReceipt): Stage12EnterpriseWebhookRequest {
  const {
    eventId,
    workspaceId,
    runId,
    ticketId,
    externalId,
    customerId,
    decision,
    scenario,
    traceId,
  } = receipt;
  return {
    eventId,
    workspaceId,
    runId,
    ticketId,
    externalId,
    customerId,
    decision,
    scenario,
    traceId,
    tenantId: identity.tenantId,
    subjectId: identity.subjectId,
    deliveryId: 'first-delivery',
    round: 1,
    attempt: 1,
    nonce: 'first-nonce',
  };
}

async function temporaryDatabase() {
  const temp = await mkdtemp(join(tmpdir(), 'stage12-enterprise-bff-'));
  cleanups.push(() => rm(temp, { recursive: true, force: true }));
  return join(temp, 'bff.db');
}

it('验证权限、工作区、写幂等键和示例来源，并把上游错误映射为公共格式', async () => {
  const handler = vi.fn(({ method, url }: { method: string; url: string; body: unknown }) => {
    if (method === 'GET') return { status: 200, body: { connector: null, receipts: [] } };
    if (url === '/v1/enterprise/connect') return { status: 200, body: { connector } };
    return { status: 409, body: { message: '幂等键已用于另一条请求' } };
  });
  const bff = await fixture(await fakeEnterprise(handler));
  const { workspaceId } = bff;
  const root = '/v1/enterprise';
  const key = 'key with spaces';
  const readOnly = { ...identity, scopes: ['runs:read'] };
  const otherTenant = { ...identity, tenantId: 'tenant-second' };
  const otherSubject = { ...identity, subjectId: 'subject-second' };
  expect(await bff.overview()).toEqual({
    connector: null,
    receipts: [],
    canWrite: true,
    canReplay: true,
  });
  expect(
    (await bff.request(`${root}?workspaceId=${workspaceId}`, { context: otherTenant })).status,
  ).toBe(404);
  expect(
    (await bff.request(`${root}?workspaceId=${workspaceId}`, { context: otherSubject })).status,
  ).toBe(404);
  expect((await bff.request(`${root}/connect`, { body: { workspaceId } })).status).toBe(400);
  expect(
    (await bff.request(`${root}/connect`, { body: { workspaceId }, key, context: readOnly }))
      .status,
  ).toBe(403);
  expect(
    (
      await bff.request(`${root}/connect`, {
        body: { workspaceId },
        key,
        context: { ...identity, idempotencyKey: 'else' },
      })
    ).status,
  ).toBe(400);
  const noApproval = { ...identity, scopes: ['runs:read', 'runs:write'] };
  expect(
    (
      await bff.request(`${root}/receipts/event-1/replay`, {
        body: { workspaceId, deliveryId: 'first-delivery' },
        key,
        context: noApproval,
      })
    ).status,
  ).toBe(403);
  expect(
    await (await bff.request(`${root}/connect`, { body: { workspaceId }, key })).json(),
  ).toEqual({ connector });

  const create = { workspaceId, runId: null, decision: 'APPROVED', scenario: 'normal' };
  expect(
    (await bff.request(`${root}/receipts`, { body: { ...create, ticketId: 'CUSTOM' }, key }))
      .status,
  ).toBe(400);
  const conflict = await bff.request(`${root}/receipts`, { body: create, key });
  expect(conflict.status).toBe(409);
  expect(((await conflict.json()) as Stage12ErrorResponse).error.code).toBe('idempotency_conflict');
  expect(handler).toHaveBeenCalledTimes(3);
  expect(handler).toHaveBeenLastCalledWith({
    method: 'POST',
    url: `${root}/receipts`,
    body: { ...create, ...enterpriseSample },
  });
});

it('只使用同工作区成功工单的真实运行编号、标题及工单编号', async () => {
  const dbPath = await temporaryDatabase();
  const handler = vi.fn(({ body }: { body: unknown }) => ({
    status: 201,
    body: { receipt: receipt(bff.workspaceId, body as Partial<EnterpriseReceipt>) },
  }));
  const bff = await fixture(await fakeEnterprise(handler), dbPath);
  const store = new Store(dbPath);
  try {
    const task: Stage12Task = {
      runId: 'run-finished',
      workspaceId: bff.workspaceId,
      title: '真实工单标题',
      scenario: 'normal',
      status: 'succeeded',
      createdAt: date,
      updatedAt: date,
      jobId: 'job-1',
      ticketId: 'WO-937',
      description: '真实说明',
      traceId: '1234567890abcdef1234567890abcdef',
      requestId: 'g4-request',
      executions: [],
      message: '',
    };
    const plan = {
      workspaceId: task.workspaceId,
      title: task.title,
      description: task.description,
      scenario: task.scenario,
    };
    const succeeded = store.tasks.reserve(plan, identity, 'task-key').record;
    succeeded.task = task;
    store.tasks.save(succeeded);
    const pending = store.tasks.reserve(plan, identity, 'other-task-key').record;
    pending.task = { ...task, runId: 'run-unfinished', status: 'running', ticketId: null };
    store.tasks.save(pending);
    const otherIdentity = { ...identity, tenantId: 'other-tenant' };
    const otherWorkspace = store.workspace(otherIdentity).id;
    const foreign = store.tasks.reserve(
      { ...plan, workspaceId: otherWorkspace },
      otherIdentity,
      'private-task-key',
    ).record;
    foreign.task = { ...task, workspaceId: otherWorkspace, runId: 'run-foreign' };
    store.tasks.save(foreign);
  } finally {
    store.close();
  }
  const create = (runId: string) =>
    bff.request('/v1/enterprise/receipts', {
      body: { workspaceId: bff.workspaceId, runId, decision: 'APPROVED', scenario: 'normal' },
      key: 'key with spaces',
    });
  expect((await create('run-foreign')).status).toBe(404);
  expect((await create('run-unfinished')).status).toBe(409);
  expect((await create('run-finished')).status).toBe(201);
  expect(handler).toHaveBeenCalledOnce();
  expect(handler.mock.calls[0]?.[0].body).toMatchObject({
    runId: 'run-finished',
    ticketId: 'WO-937',
    title: '真实工单标题',
  });
});

it('校验 Edge 凭据、标记、可信请求号、工作区、严格字段及 16 KiB 大小', async () => {
  const bff = await fixture();
  const event = webhook(receipt(bff.workspaceId));
  expect((await bff.webhook(event, 'request-1', { 'x-edge-token': 'wrong' })).status).toBe(401);
  expect((await bff.webhook(event, 'request-1', { 'x-enterprise-verified': '0' })).status).toBe(
    401,
  );
  expect((await bff.webhook(event, '')).status).toBe(401);
  expect((await bff.webhook(event, 'request-1', { 'content-type': 'text/plain' })).status).toBe(
    400,
  );
  expect((await bff.webhook({ ...event, debug: true }, 'request-1')).status).toBe(400);
  expect(
    (await bff.webhook({ ...event, nonce: 'a'.repeat(16 * 1024) }, 'request-big')).status,
  ).toBe(413);
  for (const subjectId of ['a'.repeat(129), ' ', ' subject', 'subject\n', 'sub\u200bject']) {
    expect((await bff.webhook({ ...event, subjectId }, 'request-1')).status).toBe(400);
  }
  for (const tenantId of ['a'.repeat(129), ' ', 'tenant first', 'a,b', '租户', 'tenant\n']) {
    expect((await bff.webhook({ ...event, tenantId }, 'request-1')).status).toBe(400);
  }
  expect((await bff.webhook({ ...event, tenantId: 'outside' }, 'request-1')).status).toBe(404);
  const longest = { ...event, subjectId: 'a'.repeat(128) };
  expect((await bff.webhook(longest, 'request-1')).status).toBe(404);
  expect((await bff.webhook({ ...event, subjectId: 'outside' }, 'request-1')).status).toBe(404);
  expect((await bff.webhook({ ...event, ticketId: 'WO-9000' }, 'request-1')).status).toBe(409);
  expect(await (await bff.webhook(event, 'request-1')).json()).toEqual({ duplicate: false });
});

it('首次失败写审计，重试成功仅消费一次，重启后仍能去重并拒绝同编号不同业务', async () => {
  const dbPath = await temporaryDatabase();
  const api = await fakeEnterprise(() => ({
    status: 200,
    body: { connector, receipts: [upstreamReceipt] },
  }));
  const bff = await fixture(api, dbPath);
  const upstreamReceipt = receipt(bff.workspaceId, { scenario: 'fail_once', decision: 'REJECTED' });
  const event = webhook(upstreamReceipt);
  expect((await bff.overview()).receipts[0]?.localStatus).toBe('pending');
  const first = await bff.webhook(event, 'delivery-attempt-1');
  expect(first.status).toBe(503);
  expect(((await first.json()) as Stage12ErrorResponse).error).toMatchObject({
    code: 'upstream_unavailable',
    message: '工作台暂时无法接收回执',
    requestId: 'delivery-attempt-1',
    retryable: true,
  });
  expect((await bff.overview()).receipts[0]).toMatchObject({
    localStatus: 'pending',
    audit: [{ requestId: 'delivery-attempt-1' }],
  });
  const responses = await Promise.all([
    bff.webhook({ ...event, attempt: 2, nonce: 'nonce-2' }, 'delivery-attempt-2'),
    bff.webhook({ ...event, attempt: 2, nonce: 'nonce-3' }, 'delivery-duplicate'),
  ]);
  const outcomes = (await Promise.all(responses.map((response) => response.json()))) as {
    duplicate: boolean;
  }[];
  expect(outcomes.map(({ duplicate }) => duplicate).sort()).toEqual([false, true]);
  const prior = (await bff.overview()).receipts[0];
  expect(prior).toMatchObject({ localStatus: 'rejected' });
  expect(prior?.audit).toHaveLength(2);
  await bff.close();

  const restarted = await fixture(api, dbPath);
  expect(restarted.workspaceId).toBe(bff.workspaceId);
  const duplicate = await restarted.webhook(
    { ...event, nonce: 'nonce-after-restart' },
    'request-after-restart',
  );
  expect(duplicate.status).toBe(200);
  expect(await duplicate.json()).toEqual({ duplicate: true });
  expect(
    (
      await restarted.webhook(
        { ...event, decision: 'APPROVED', nonce: 'new-fields' },
        'request-conflict',
      )
    ).status,
  ).toBe(409);
  expect((await restarted.overview()).receipts[0]).toEqual(prior);
});

it('持续失败保留三个原请求号，补偿轮在同一事件追加成功审计', async () => {
  const api = await fakeEnterprise(({ method }) =>
    method === 'POST'
      ? { status: 200, body: { receipt: upstreamReceipt } }
      : { status: 200, body: { connector, receipts: [upstreamReceipt] } },
  );
  const bff = await fixture(api);
  const upstreamReceipt = receipt(bff.workspaceId, { scenario: 'always_fail' });
  const event = webhook(upstreamReceipt);
  for (const attempt of [1, 2, 3]) {
    const result = await bff.webhook(
      { ...event, attempt, nonce: `nonce-${attempt}` },
      `first-attempt-${attempt}`,
    );
    expect(result.status).toBe(503);
  }
  const original = upstreamReceipt.deliveries[0];
  if (!original) throw new Error('缺少原投递');
  upstreamReceipt.deliveries = [
    { ...original, status: 'dead_letter' },
    { ...original, deliveryId: 'replay-delivery', round: 2, requestId: 'replay-origin' },
  ];
  const replay = await bff.request('/v1/enterprise/receipts/event-1/replay', {
    body: { workspaceId: bff.workspaceId, deliveryId: original.deliveryId },
    key: 'key with spaces',
  });
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ receipt: { localStatus: 'pending' } });
  const recovered = await bff.webhook(
    {
      ...event,
      deliveryId: 'replay-delivery',
      round: 2,
      nonce: 'nonce-replay',
    },
    'second-attempt-1',
  );
  expect(await recovered.json()).toEqual({ duplicate: false });
  const overview = await bff.overview();
  expect(overview.receipts[0]?.localStatus).toBe('approved');
  expect(overview.receipts[0]?.audit.map(({ requestId }) => requestId)).toEqual([
    'first-attempt-1',
    'first-attempt-2',
    'first-attempt-3',
    'second-attempt-1',
  ]);
});

it('成功审计写入中断时回滚投影和去重记录，恢复后可重新消费', async () => {
  const path = await temporaryDatabase();
  const api = await fakeEnterprise(() => ({
    status: 200,
    body: { connector, receipts: [upstreamReceipt] },
  }));
  const bff = await fixture(api, path);
  const upstreamReceipt = receipt(bff.workspaceId);
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TRIGGER reject_audit BEFORE INSERT ON enterprise_audit
             BEGIN SELECT RAISE(ABORT, '测试审计写入失败'); END;`);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await bff.webhook(webhook(upstreamReceipt), 'first')).status).toBe(500);
    } finally {
      log.mockRestore();
    }
    expect(db.prepare('SELECT COUNT(*) AS count FROM enterprise_events').get()?.count).toBe(0);
    expect((await bff.overview()).receipts[0]).toMatchObject({ localStatus: 'pending', audit: [] });
    db.exec('DROP TRIGGER reject_audit');
    expect(await (await bff.webhook(webhook(upstreamReceipt), 'second')).json()).toEqual({
      duplicate: false,
    });
    expect((await bff.overview()).receipts[0]).toMatchObject({
      localStatus: 'approved',
      audit: [{ requestId: 'second' }],
    });
  } finally {
    db.close();
  }
});
