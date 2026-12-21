import type {
  Stage12DesktopNote,
  Stage12DesktopSaveRequest,
  Stage12EnterpriseWebhookRequest,
  Stage12RequestContext,
} from '@mll/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentClient } from '../src/agent.ts';
import { createBffApp } from '../src/app.ts';
import { enterpriseSample, type EnterpriseReceipt } from '../src/enterprise-protocol.ts';
import type { EnterpriseApi } from '../src/enterprise.ts';

const root = '/v1/desktop/notes';
const edgeToken = 'test-edge-token';
const identity: Stage12RequestContext = {
  tenantId: 'tenant-one',
  subjectId: 'subject-one',
  requestId: 'request-1',
  scopes: ['runs:read', 'runs:write'],
};
const readOnly = { ...identity, scopes: ['runs:read'] };
const anotherSubject = { ...identity, subjectId: 'subject-two' };
const anotherTenant = { ...identity, tenantId: 'tenant-two' };
const agent = {
  createRun: vi.fn<AgentClient['createRun']>(),
  getRun: vi.fn<AgentClient['getRun']>(),
  cancelRun: vi.fn<AgentClient['cancelRun']>(),
  decideApproval: vi.fn<AgentClient['decideApproval']>(),
  readEvents: vi.fn<AgentClient['readEvents']>(),
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(databasePath = ':memory:') {
  const receipts: EnterpriseReceipt[] = [];
  const enterprise: EnterpriseApi = {
    overview: () => Promise.resolve({ connector: null, receipts }),
    connect: vi.fn<EnterpriseApi['connect']>(),
    create: vi.fn<EnterpriseApi['create']>(),
    replay: vi.fn<EnterpriseApi['replay']>(),
  };
  const bff = createBffApp({
    databasePath,
    apiKey: 'test-upstream-key',
    realtimeUrl: 'http://127.0.0.1:9',
    allowedOrigins: [],
    internalToken: edgeToken,
    enterprise,
    agent,
  });
  await new Promise<void>((resolve) => bff.server.listen(0, '127.0.0.1', resolve));
  const address = bff.server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未启动');
  const url = `http://127.0.0.1:${address.port}`;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await bff.close();
  }
  cleanups.push(close);

  function get(
    route: string,
    context: Stage12RequestContext = identity,
    headers?: Record<string, string>,
  ) {
    return fetch(url + route, { headers: { ...edgeHeaders(context), ...headers } });
  }
  async function workspace(context = identity): Promise<string> {
    const response = await get('/v1/workspaces', context);
    const body = (await response.json()) as { workspaces: [{ id: string }] };
    return body.workspaces[0].id;
  }
  function post(body: object, key?: string, context = identity, route = root) {
    return fetch(url + route, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        ...edgeHeaders(context),
        'content-type': 'application/json',
        ...(key === undefined ? {} : { 'idempotency-key': key }),
      },
    });
  }
  function webhook(workspaceId: string, overrides: Partial<Stage12EnterpriseWebhookRequest> = {}) {
    const payload: Stage12EnterpriseWebhookRequest = {
      workspaceId,
      eventId: 'event-1',
      tenantId: identity.tenantId,
      subjectId: identity.subjectId,
      runId: null,
      ticketId: enterpriseSample.ticketId,
      externalId: 'INC-123',
      customerId: 'CRM-042',
      decision: 'APPROVED',
      scenario: 'normal',
      traceId: '1234567890abcdef1234567890abcdef',
      deliveryId: 'delivery-1',
      round: 1,
      attempt: 1,
      nonce: 'nonce-1',
      ...overrides,
    };
    if (!receipts.some(({ eventId }) => eventId === payload.eventId)) {
      const { eventId, runId, ticketId, externalId, customerId, decision, scenario, traceId } =
        payload;
      receipts.push({
        eventId,
        workspaceId,
        runId,
        ticketId,
        title: enterpriseSample.title,
        externalId,
        customerId,
        decision,
        scenario,
        traceId,
        createdAt: '2026-02-01T00:00:00Z',
        deliveries: [],
      });
    }
    return fetch(url + '/v1/webhooks/enterprise', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: {
        'content-type': 'application/json',
        'x-edge-token': edgeToken,
        'x-enterprise-verified': '1',
        'x-request-id': 'request-webhook',
      },
    });
  }
  return { close, get, post, webhook, workspace };
}

function edgeHeaders(context: Stage12RequestContext) {
  return {
    'x-edge-token': edgeToken,
    'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
  };
}

function notePath(workspaceId: string, eventId = 'event-1'): string {
  return `${root}?workspaceId=${workspaceId}&eventId=${eventId}`;
}

function submission(workspaceId: string, eventId = 'event-1'): Stage12DesktopSaveRequest {
  return { workspaceId, eventId, deviceId: 'desktop-one', baseVersion: 0, text: ' 核对完成 ✅\n' };
}

async function note(response: Response): Promise<Stage12DesktopNote> {
  expect(response.status).toBe(200);
  return (await response.json()) as Stage12DesktopNote;
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toMatchObject({ error: { code, retryable: false } });
}

it('回执须消费成功，备注只追加自己的版本及审计', async () => {
  const bff = await fixture();
  const workspace = await bff.workspace();
  const path = notePath(workspace);
  const body = submission(workspace);
  await expectError(await bff.get(path), 404, 'not_found');
  expect((await bff.webhook(workspace, { scenario: 'always_fail' })).status).toBe(503);
  await expectError(await bff.get(path), 404, 'not_found');
  await expectError(await bff.post(body, 'save-1'), 404, 'not_found');

  expect(
    (
      await bff.webhook(workspace, {
        scenario: 'always_fail',
        deliveryId: 'delivery-replay',
        round: 2,
      })
    ).status,
  ).toBe(200);
  const overview = () => bff.get(`/v1/enterprise?workspaceId=${workspace}`);
  const original: unknown = await (await overview()).json();
  expect(original).toMatchObject({
    receipts: [
      {
        eventId: 'event-1',
        ticketId: 'WO-1001',
        externalId: 'INC-123',
        localStatus: 'approved',
        audit: [{ message: '工作台暂时无法接收回执' }, { message: '已同步企业批准结果' }],
      },
    ],
  });
  expect(await note(await bff.get(path, readOnly))).toEqual({
    workspaceId: workspace,
    eventId: body.eventId,
    version: 0,
    text: '',
    canWrite: false,
    audit: [],
  });
  const saved = await note(await bff.post(body, 'save-1'));
  const occurredAt = saved.audit[0]?.occurredAt;
  expect(occurredAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(saved).toEqual({
    workspaceId: workspace,
    eventId: body.eventId,
    version: 1,
    text: body.text,
    canWrite: true,
    audit: [
      {
        version: 1,
        deviceId: body.deviceId,
        requestId: identity.requestId,
        occurredAt,
      },
    ],
  });
  expect(await note(await bff.get(path))).toEqual(saved);
  expect(await (await overview()).json()).toEqual(original);
});

it('按可信租户及主体隔离，设备相同也不能读写另一工作区', async () => {
  const bff = await fixture();
  const workspace = await bff.workspace();
  const foreignWorkspace = await bff.workspace(anotherSubject);
  const path = notePath(workspace);
  const body = submission(workspace);
  expect((await bff.webhook(workspace)).status).toBe(200);
  expect(
    (
      await bff.webhook(foreignWorkspace, {
        eventId: 'event-foreign',
        subjectId: anotherSubject.subjectId,
        decision: 'REJECTED',
      })
    ).status,
  ).toBe(200);
  await expectError(await bff.get(path, identity, { 'x-edge-token': '' }), 401, 'unauthorized');
  const writeOnly = { ...identity, scopes: ['runs:write'] };
  await expectError(await bff.get(path, writeOnly), 403, 'forbidden');
  await expectError(await bff.post(body, 'same-key', readOnly), 403, 'forbidden');
  await expectError(await bff.post(body, 'same-key', writeOnly), 403, 'forbidden');
  for (const foreignIdentity of [anotherTenant, anotherSubject]) {
    await expectError(await bff.get(path, foreignIdentity), 404, 'not_found');
    await expectError(await bff.post(body, 'same-key', foreignIdentity), 404, 'not_found');
  }
  await expectError(await bff.get(notePath(workspace, 'event-foreign')), 404, 'not_found');
  await expectError(
    await bff.post(submission(workspace, 'event-foreign'), 'same-key'),
    404,
    'not_found',
  );

  const own = await note(await bff.post(body, 'same-key'));
  const foreign = await note(
    await bff.post(submission(foreignWorkspace, 'event-foreign'), 'same-key', anotherSubject),
  );
  expect(foreign.version).toBe(1);
  expect(own.version).toBe(1);
  expect(foreign.workspaceId).toBe(foreignWorkspace);
  expect(await note(await bff.get(path))).toEqual(own);
});

it('严格校验幂等键、字段、查询及 Unicode 码点数，保留原文', async () => {
  const bff = await fixture();
  const workspace = await bff.workspace();
  const body = submission(workspace);
  expect((await bff.webhook(workspace)).status).toBe(200);
  await expectError(await bff.get(`${root}?workspaceId=${workspace}`), 400, 'invalid_request');
  for (const extra of ['&eventId=event-1', '&deviceId=desktop-one']) {
    await expectError(await bff.get(notePath(workspace) + extra), 400, 'invalid_request');
  }
  await expectError(
    await bff.post(body, 'save', identity, notePath(workspace)),
    400,
    'invalid_request',
  );
  await expectError(await bff.post(body), 400, 'invalid_request');
  await expectError(
    await bff.post(body, 'save', { ...identity, idempotencyKey: 'different-key' }),
    400,
    'invalid_request',
  );
  const missingDevice = {
    workspaceId: body.workspaceId,
    eventId: body.eventId,
    baseVersion: body.baseVersion,
    text: body.text,
  };
  for (const invalidBody of [
    missingDevice,
    { ...body, subjectId: identity.subjectId },
    { ...body, deviceId: '../desktop' },
    { ...body, eventId: 1 },
    { ...body, workspaceId: '' },
    { ...body, baseVersion: -1 },
    { ...body, baseVersion: 1.5 },
    { ...body, baseVersion: '0' },
    { ...body, baseVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...body, text: '\u3000\n\t' },
    { ...body, text: '无效 \ud800 字符' },
    { ...body, text: '😀'.repeat(501) },
  ]) {
    await expectError(await bff.post(invalidBody, 'save'), 400, 'invalid_request');
  }
  await expectError(
    await bff.post({ ...body, text: '中'.repeat(22_000) }, 'save'),
    413,
    'invalid_request',
  );
  const text = ` ${'😀'.repeat(497)}\u0000\n`;
  expect(await note(await bff.post({ ...body, text }, 'save'))).toMatchObject({ text, version: 1 });
  expect(await note(await bff.get(notePath(workspace)))).toMatchObject({ text });
});

it('竞争写入只提交一份，旧基线不能覆盖，相同幂等键只认原始参数', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stage12-desktop-bff-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'bff.db');
  const bff = await fixture(databasePath);
  const peer = await fixture(databasePath);
  const workspace = await bff.workspace();
  expect((await bff.webhook(workspace)).status).toBe(200);
  expect((await bff.webhook(workspace, { eventId: 'event-2' })).status).toBe(200);
  const body = submission(workspace);
  const competitor = { ...body, deviceId: 'desktop-two', text: '另一台设备的核对结果' };
  const outcomes = await Promise.all([bff.post(body, 'save-1'), peer.post(competitor, 'save-2')]);
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409]);
  const firstWon = outcomes[0]?.status === 200;
  const [accepted, rejected] = firstWon ? [outcomes[0], outcomes[1]] : [outcomes[1], outcomes[0]];
  const winningBody = firstWon ? body : competitor;
  const winningKey = firstWon ? 'save-1' : 'save-2';
  await expectError(rejected, 409, 'invalid_request');
  const firstSave = await note(accepted);
  expect(firstSave).toMatchObject({ text: winningBody.text, version: 1 });
  const next = await note(await peer.post({ ...body, baseVersion: 1, text: '新版本' }, 'next'));
  expect(next.audit.map(({ version }) => version)).toEqual([1, 2]);
  expect(
    await note(await peer.post(winningBody, winningKey, { ...identity, requestId: 'retry' })),
  ).toEqual(firstSave);
  for (const changed of [
    { ...winningBody, eventId: 'event-2' },
    { ...winningBody, deviceId: 'different-device' },
    { ...winningBody, baseVersion: 1 },
    { ...winningBody, text: '不同原文' },
  ]) {
    const changedResponse = await bff.post(changed, winningKey);
    await expectError(changedResponse, 409, 'idempotency_conflict');
  }
  expect(await note(await bff.get(notePath(workspace)))).toEqual(next);
  expect(await note(await bff.get(notePath(workspace, 'event-2')))).toMatchObject({ version: 0 });
});

it('重启后重放仍返回原版本，审计按版本取最新 20 条', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stage12-desktop-bff-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'bff.db');
  const bff = await fixture(databasePath);
  const workspace = await bff.workspace();
  expect((await bff.webhook(workspace)).status).toBe(200);
  const body = submission(workspace);
  const first = await bff.post(body, 'save-1');
  expect(first.status).toBe(200);
  const originalResponse = await first.text();
  for (let n = 2; n <= 22; n++) {
    const updated = await bff.post(
      { ...body, baseVersion: n - 1, text: `备注版本 ${n}` },
      `save-${n}`,
    );
    expect(updated.status).toBe(200);
    await updated.arrayBuffer();
  }
  await bff.close();
  const restarted = await fixture(databasePath);
  const returned = await restarted.post(body, 'save-1', { ...identity, requestId: 'retry' });
  expect(returned.status).toBe(200);
  expect(await returned.text()).toBe(originalResponse);
  const latest = await note(await restarted.get(notePath(workspace)));
  expect(latest.version).toBe(22);
  expect(latest.audit.map(({ version }) => version)).toEqual(
    Array.from({ length: 20 }, (_, index) => index + 3),
  );
});
