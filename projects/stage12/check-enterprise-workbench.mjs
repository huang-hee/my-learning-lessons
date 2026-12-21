import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  requestMedia,
  responseMedia,
  validateJson,
} from '../../packages/contracts/test/openapi-support.mjs';
import { checkDesktopSync, desktopNoteUrl } from './check-desktop-workbench.mjs';

const overviewPath = '/enterprise';
const connectPath = '/enterprise/connect';
const receiptsPath = '/enterprise/receipts';
const replayPath = '/enterprise/receipts/{eventId}/replay';
const webhookPath = '/v1/webhooks/enterprise';
const readScope = 'runs:read';
const writerScope = 'runs:read runs:write';
const fullScope = 'runs:read runs:write approvals:write';
const failureMessage = '工作台暂时无法接收回执';

function expectStatus({ status, body }, expected) {
  assert.equal(status, expected, JSON.stringify(body));
  return body;
}

function expectResponse(response, path, method, status) {
  const body = expectStatus(response, status);
  assert.equal(validateJson(responseMedia('/v1' + path, method, status), body), null);
  return body;
}

function replayUrl(eventId) {
  return `${receiptsPath}/${eventId}/replay`;
}

function auditIds(receipt, count) {
  assert.equal(receipt.audit.length, count);
  const ids = receipt.audit.map(({ requestId, message }) => {
    assert.ok(requestId);
    assert.ok(message);
    return requestId;
  });
  assert.equal(new Set(ids).size, count);
  return ids;
}

function assertDelivery(delivery, status, httpStatuses) {
  assert.equal(delivery.status, status);
  assert.deepEqual(
    delivery.attempts.map(({ attempt, httpStatus }) => [attempt, httpStatus]),
    httpStatuses.map((httpStatus, index) => [index + 1, httpStatus]),
  );
  let previous = Date.parse(delivery.createdAt);
  for (const { occurredAt, message, httpStatus } of delivery.attempts) {
    assert.ok(Date.parse(occurredAt) >= previous);
    assert.ok(message);
    if (httpStatus === 503) assert.equal(message, failureMessage);
    previous = Date.parse(occurredAt);
  }
}

export async function enterpriseMatrix({
  check,
  request,
  waitFor,
  workspaceIdFor,
  stack,
  origin,
  signal,
  recordEvidence,
}) {
  async function account() {
    const claims = { tenant_id: 'enterprise-workbench', sub: randomUUID() };
    const token = stack.token({ ...claims, scope: fullScope });
    return { claims, token, workspaceId: await workspaceIdFor(token) };
  }

  function post(path, body, token, headers) {
    return request(path, { method: 'POST', token, body, headers });
  }

  function write(path, body, token, key = randomUUID(), headers = {}) {
    return post(path, body, token, { 'idempotency-key': key, ...headers });
  }

  function overview({ workspaceId, token }) {
    return request(`${overviewPath}?workspaceId=${workspaceId}`, { token });
  }

  async function readOverview(owner) {
    return expectResponse(await overview(owner), overviewPath, 'get', 200);
  }

  async function connect(owner, key) {
    const body = { workspaceId: owner.workspaceId };
    assert.equal(validateJson(requestMedia('/v1' + connectPath, 'post'), body), null);
    return expectResponse(
      await write(connectPath, body, owner.token, key),
      connectPath,
      'post',
      200,
    ).connector;
  }

  function payload(owner, overrides) {
    return {
      workspaceId: owner.workspaceId,
      runId: null,
      decision: 'APPROVED',
      scenario: 'normal',
      ...overrides,
    };
  }

  async function create(owner, overrides) {
    const body = payload(owner, overrides);
    assert.equal(validateJson(requestMedia('/v1' + receiptsPath, 'post'), body), null);
    return expectResponse(await write(receiptsPath, body, owner.token), receiptsPath, 'post', 201)
      .receipt;
  }

  async function waitDelivery(owner, eventId, status) {
    let actual;
    return waitFor(
      `回执 ${eventId} 进入 ${status}`,
      async () => {
        const { receipts } = await readOverview(owner);
        const receipt = receipts.find((entry) => entry.eventId === eventId);
        actual = receipt?.deliveries.at(-1)?.status;
        return actual === status && receipt;
      },
      () => `，当前状态为 ${actual}`,
      15_000,
    );
  }

  function webhookPayload({ claims }, receipt, overrides) {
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
    const { deliveryId, round } = receipt.deliveries.at(-1);
    return {
      eventId,
      tenantId: claims.tenant_id,
      subjectId: claims.sub,
      workspaceId,
      runId,
      ticketId,
      externalId,
      customerId,
      decision,
      scenario,
      traceId,
      deliveryId,
      round,
      attempt: 1,
      nonce: randomUUID(),
      ...overrides,
    };
  }

  function signWebhook(raw, timestamp = Math.floor(Date.now() / 1000)) {
    return {
      'x-webhook-timestamp': String(timestamp),
      'x-webhook-signature':
        'sha256=' +
        createHmac('sha256', stack.enterprise.webhookSecret)
          .update(`${timestamp}.${raw}`)
          .digest('hex'),
    };
  }

  async function webhook(raw, headers) {
    const response = await fetch(stack.address + webhookPath, {
      method: 'POST',
      body: raw,
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    return {
      status: response.status,
      body: await response.json(),
      requestId: response.headers.get('x-request-id'),
    };
  }

  await check('企业连接按工作区建立，正常批准与企业驳回分别同步，投递创建可去重', async () => {
    const owner = await account();
    assert.deepEqual(await readOverview(owner), {
      connector: null,
      receipts: [],
      canWrite: true,
      canReplay: true,
    });
    expectResponse(
      await write(receiptsPath, payload(owner), owner.token),
      receiptsPath,
      'post',
      409,
    );
    const connector = await connect(owner);
    assert.equal(connector.name, '华东审批中心');
    assert.deepEqual(await connect(owner), connector);
    assert.deepEqual((await readOverview(owner)).connector, connector);

    const body = payload(owner);
    const key = `create ${randomUUID()}`;
    const traceId = randomBytes(16).toString('hex');
    const requestId = randomUUID();
    const headers = { traceparent: `00-${traceId}-0123456789abcdef-01`, 'x-request-id': requestId };
    const responses = await Promise.all([
      write(receiptsPath, body, owner.token, key, headers),
      write(receiptsPath, body, owner.token, key, headers),
    ]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
    const [first, same] = responses.map(
      (response) => expectResponse(response, receiptsPath, 'post', response.status).receipt,
    );
    assert.equal(first.eventId, same.eventId);
    assert.equal(first.traceId, traceId);
    assert.equal(first.workspaceId, owner.workspaceId);
    assert.equal(first.runId, null);
    assert.equal(first.ticketId, 'WO-1001');
    assert.equal(first.title, '上海住宿超标复核');
    assert.equal(first.externalId, 'INC-123');
    assert.equal(first.customerId, 'CRM-042');
    assert.equal(first.decision, 'APPROVED');
    assert.equal(first.deliveries.length, 1);
    assert.equal(first.deliveries[0].requestId, requestId);
    assert.equal(first.deliveries[0].round, 1);
    expectResponse(
      await write(receiptsPath, { ...body, decision: 'REJECTED' }, owner.token, key),
      receiptsPath,
      'post',
      409,
    );

    const approved = await waitDelivery(owner, first.eventId, 'delivered');
    assert.equal(approved.localStatus, 'approved');
    assertDelivery(approved.deliveries[0], 'delivered', [200]);
    assert.notEqual(auditIds(approved, 1)[0], requestId);

    const second = await create(owner, { decision: 'REJECTED' });
    const rejected = await waitDelivery(owner, second.eventId, 'delivered');
    assert.equal(rejected.decision, 'REJECTED');
    assert.equal(rejected.localStatus, 'rejected');
    assert.equal(rejected.ticketId, approved.ticketId);
    assert.equal(rejected.externalId, 'INC-124');
    assertDelivery(rejected.deliveries[0], 'delivered', [200]);
    auditIds(rejected, 1);
    assert.deepEqual((await readOverview(owner)).receipts, [rejected, approved]);
  });

  await check('企业投递首次收到 503 后自动重试并在原轮次同步', async () => {
    const owner = await account();
    await connect(owner);
    const first = await create(owner, { scenario: 'fail_once' });
    const retrying = await waitDelivery(owner, first.eventId, 'retry_wait');
    assert.equal(retrying.decision, 'APPROVED');
    assert.equal(retrying.localStatus, 'pending');
    assertDelivery(retrying.deliveries[0], 'retry_wait', [503]);
    assert.equal(retrying.audit[0]?.message, failureMessage);
    const done = await waitDelivery(owner, first.eventId, 'delivered');
    assert.equal(done.localStatus, 'approved');
    assert.equal(done.deliveries.length, 1);
    assert.equal(done.deliveries[0].deliveryId, retrying.deliveries[0].deliveryId);
    assertDelivery(done.deliveries[0], 'delivered', [503, 200]);
    assert.deepEqual(done.audit.slice(0, 1), retrying.audit);
    auditIds(done, 2);
  });

  await check('企业回执死信重放后进入 Rust 离线队列，重试与版本冲突保留原审计', async () => {
    const owner = await account();
    await connect(owner);
    const first = await create(owner, { scenario: 'always_fail' });
    const failed = await waitDelivery(owner, first.eventId, 'dead_letter');
    assert.equal(failed.decision, 'APPROVED');
    assert.equal(failed.localStatus, 'pending');
    assert.equal(failed.deliveries.length, 1);
    const [original] = failed.deliveries;
    assertDelivery(original, 'dead_letter', [503, 503, 503]);
    auditIds(failed, 3);
    assert.deepEqual(
      failed.audit.map(({ message }) => message),
      Array(3).fill(failureMessage),
    );
    const notes = desktopNoteUrl({ workspaceId: owner.workspaceId, eventId: failed.eventId });
    expectStatus(await request(notes, { token: owner.token }), 404);
    expectStatus(
      await write(
        '/desktop/notes',
        {
          workspaceId: owner.workspaceId,
          eventId: failed.eventId,
          deviceId: randomUUID(),
          baseVersion: 0,
          text: '回执尚未同步',
        },
        owner.token,
      ),
      404,
    );

    await stack.restartEnterprise();
    await stack.restartBff();
    assert.deepEqual((await readOverview(owner)).receipts, [failed]);
    const url = replayUrl(failed.eventId);
    const body = { workspaceId: owner.workspaceId, deliveryId: original.deliveryId };
    const key = randomUUID();
    const requestId = randomUUID();
    const headers = { 'x-request-id': requestId };
    assert.equal(validateJson(requestMedia('/v1' + replayPath, 'post'), body), null);
    const responses = await Promise.all([
      write(url, body, owner.token, key, headers),
      write(url, body, owner.token, key, headers),
    ]);
    const [replay, same] = responses.map(
      (response) => expectResponse(response, replayPath, 'post', 200).receipt,
    );
    assert.equal(replay.eventId, failed.eventId);
    assert.equal(replay.traceId, failed.traceId);
    assert.equal(replay.deliveries.length, 2);
    const latest = replay.deliveries[1];
    assert.notEqual(latest.deliveryId, original.deliveryId);
    assert.equal(same.deliveries[1].deliveryId, latest.deliveryId);
    assert.equal(latest.requestId, requestId);
    assert.equal(latest.round, 2);
    expectResponse(
      await write(url, { ...body, deliveryId: randomUUID() }, owner.token, key),
      replayPath,
      'post',
      409,
    );
    expectResponse(await write(url, body, owner.token), replayPath, 'post', 409);

    const done = await waitDelivery(owner, failed.eventId, 'delivered');
    assert.equal(done.localStatus, 'approved');
    assert.equal(done.externalId, failed.externalId);
    assert.deepEqual(done.deliveries[0], original);
    assertDelivery(done.deliveries[1], 'delivered', [200]);
    assert.deepEqual(done.audit.slice(0, 3), failed.audit);
    const requestIds = auditIds(done, 4);
    assert.ok(!requestIds.includes(original.requestId));
    assert.ok(!requestIds.includes(latest.requestId));
    expectResponse(
      await write(url, { ...body, deliveryId: latest.deliveryId }, owner.token),
      replayPath,
      'post',
      409,
    );
    const repeated = expectResponse(
      await write(url, body, owner.token, key),
      replayPath,
      'post',
      200,
    ).receipt;
    assert.equal(repeated.deliveries[1].deliveryId, latest.deliveryId);
    assert.deepEqual((await readOverview(owner)).receipts, [done]);
    const desktop = await checkDesktopSync({
      owner,
      receipt: done,
      request,
      workspaceIdFor,
      stack,
      origin,
      signal,
    });
    assert.deepEqual((await readOverview(owner)).receipts, [done]);
    recordEvidence?.('enterpriseDesktop', {
      workspaceId: done.workspaceId,
      eventId: done.eventId,
      traceId: done.traceId,
      ticketId: done.ticketId,
      externalId: done.externalId,
      localStatus: done.localStatus,
      deliveries: done.deliveries.map(({ deliveryId, round, requestId, status, attempts }) => ({
        deliveryId,
        round,
        requestId,
        status,
        attempts: attempts.map(({ attempt, httpStatus, occurredAt }) => ({
          attempt,
          httpStatus,
          occurredAt,
        })),
      })),
      enterpriseAudit: done.audit.map(({ requestId, occurredAt }) => ({ requestId, occurredAt })),
      desktop,
    });
  });

  await check('企业回调校验原始字节、时间戳和原包重放，按事件去重且保留唯一消费审计', async () => {
    const owner = await account();
    await connect(owner);
    const first = await create(owner);
    const delivered = await waitDelivery(owner, first.eventId, 'delivered');
    await stack.restartBff();
    const event = webhookPayload(owner, delivered);
    assert.equal(validateJson(requestMedia(webhookPath, 'post'), event), null);
    const raw = JSON.stringify(event, null, 2);
    const signed = signWebhook(raw);
    const untrustedRequestId = randomUUID();

    expectStatus(await webhook(raw), 401);
    expectStatus(await webhook(raw, { ...signed, 'x-enterprise-verified': '1' }), 400);
    expectStatus(await webhook(JSON.stringify(event), signed), 401);
    expectStatus(await webhook(raw, signWebhook(raw, Math.floor(Date.now() / 1000) - 900)), 401);
    const large = ' '.repeat(16 * 1024) + raw;
    expectStatus(await webhook(large, signWebhook(large)), 413);
    const extra = JSON.stringify({ ...webhookPayload(owner, delivered), extra: true });
    expectStatus(await webhook(extra, signWebhook(extra)), 400);

    const valid = await webhook(raw, { ...signed, 'x-request-id': untrustedRequestId });
    const body = expectStatus(valid, 200);
    assert.equal(validateJson(responseMedia(webhookPath, 'post', 200), body), null);
    assert.deepEqual(body, { duplicate: true });
    assert.ok(valid.requestId);
    assert.notEqual(valid.requestId, untrustedRequestId);
    expectStatus(await webhook(raw, signed), 409);

    for (const overrides of [
      { tenantId: randomUUID() },
      { subjectId: randomUUID() },
      { workspaceId: randomUUID() },
    ]) {
      const foreign = JSON.stringify(webhookPayload(owner, delivered, overrides));
      expectStatus(await webhook(foreign, signWebhook(foreign)), 404);
    }
    const conflicting = JSON.stringify(webhookPayload(owner, delivered, { decision: 'REJECTED' }));
    expectStatus(await webhook(conflicting, signWebhook(conflicting)), 409);
    assert.deepEqual((await readOverview(owner)).receipts, [delivered]);
  });

  await check('企业操作校验读写与重放权限，租户、主体和工作区互相隔离', async () => {
    const owner = await account();
    const { claims, workspaceId } = owner;
    await connect(owner);
    const first = await create(owner, { scenario: 'always_fail' });
    const failed = await waitDelivery(owner, first.eventId, 'dead_letter');
    const replay = replayUrl(failed.eventId);
    const body = payload(owner);
    const replayBody = { workspaceId, deliveryId: failed.deliveries[0].deliveryId };
    const reader = stack.token({ ...claims, scope: readScope });
    const writer = stack.token({ ...claims, scope: writerScope });
    const approver = stack.token({ ...claims, scope: 'runs:read approvals:write' });
    const writeOnly = stack.token({ ...claims, scope: 'runs:write' });
    assert.deepEqual(await readOverview({ ...owner, token: reader }), {
      connector: (await readOverview(owner)).connector,
      receipts: [failed],
      canWrite: false,
      canReplay: false,
    });
    const writable = await readOverview({ ...owner, token: writer });
    assert.equal(writable.canWrite, true);
    assert.equal(writable.canReplay, false);
    expectStatus(await overview({ ...owner, token: writeOnly }), 403);
    expectStatus(await write(connectPath, { workspaceId }, reader), 403);
    expectStatus(await write(receiptsPath, body, reader), 403);
    for (const token of [reader, writer, approver]) {
      expectStatus(await write(replay, replayBody, token), 403);
    }
    expectStatus(await post(connectPath, { workspaceId }, owner.token), 400);
    expectStatus(await post(receiptsPath, body, owner.token), 400);
    expectStatus(await post(replay, replayBody, owner.token), 400);

    for (const foreignClaims of [
      { ...claims, sub: randomUUID() },
      { ...claims, tenant_id: randomUUID() },
    ]) {
      const token = stack.token({ ...foreignClaims, scope: fullScope });
      expectStatus(await overview({ workspaceId, token }), 404);
      expectStatus(await write(connectPath, { workspaceId }, token), 404);
      expectStatus(await write(receiptsPath, body, token), 404);
      expectStatus(await write(replay, replayBody, token), 404);
      const own = await workspaceIdFor(token);
      const foreign = await readOverview({ workspaceId: own, token });
      assert.notEqual(own, workspaceId);
      assert.equal(foreign.connector, null);
      assert.deepEqual(foreign.receipts, []);
      expectStatus(await write(replay, { ...replayBody, workspaceId: own }, token), 404);
    }
    const missing = randomUUID();
    expectStatus(await overview({ ...owner, workspaceId: missing }), 404);
    expectStatus(await write(connectPath, { workspaceId: missing }, owner.token), 404);
    expectStatus(await write(receiptsPath, { ...body, workspaceId: missing }, owner.token), 404);
    assert.deepEqual((await readOverview(owner)).receipts, [failed]);
  });

  await check(
    '企业回执使用当前工作区真实 Go 工单，拒绝替换工单内容或重复建立不同回执',
    async () => {
      const owner = await account();
      await connect(owner);
      const { workspaceId, token } = owner;
      const title = '企业审批联调工单';
      const { task } = expectStatus(
        await write(
          '/tasks',
          { workspaceId, title, description: '走真实的建单审批。', scenario: 'normal' },
          token,
        ),
        201,
      );
      const path = `/tasks/${task.runId}`;
      function status(value) {
        return waitFor(`工单进入 ${value}`, async () => {
          const result = expectStatus(await request(path, { token }), 200).task;
          return result.status === value && result;
        });
      }
      const waiting = await status('waiting_approval');
      assert.equal(waiting.ticketId, null);
      const body = payload(owner, { runId: task.runId, decision: 'REJECTED' });
      expectResponse(await write(receiptsPath, body, token), receiptsPath, 'post', 409);
      expectStatus(await post(path + '/decision', { decision: 'approve' }, token), 200);
      const done = await status('succeeded');
      assert.match(done.ticketId, /^WO-\d+$/);
      assert.equal(done.title, title);
      const historyPath = path + '/events?after=0';
      const history = expectStatus(await request(historyPath, { token }), 200);

      expectStatus(
        await write(receiptsPath, { ...body, ticketId: 'WO-9999', title: '伪造标题' }, token),
        400,
      );
      const foreign = await account();
      await connect(foreign);
      expectStatus(
        await write(receiptsPath, payload(foreign, { runId: task.runId }), foreign.token),
        404,
      );
      const key = randomUUID();
      const first = expectResponse(
        await write(receiptsPath, body, token, key),
        receiptsPath,
        'post',
        201,
      ).receipt;
      assert.equal(first.runId, done.runId);
      assert.equal(first.ticketId, done.ticketId);
      assert.equal(first.title, done.title);
      const same = expectResponse(
        await write(receiptsPath, body, token, key),
        receiptsPath,
        'post',
        200,
      ).receipt;
      assert.equal(same.eventId, first.eventId);
      expectResponse(
        await write(receiptsPath, { ...body, decision: 'APPROVED' }, token),
        receiptsPath,
        'post',
        409,
      );
      const receipt = await waitDelivery(owner, first.eventId, 'delivered');
      assert.equal(receipt.localStatus, 'rejected');
      assert.deepEqual((await readOverview(owner)).receipts, [receipt]);
      assert.deepEqual((await readOverview(foreign)).receipts, []);
      assert.deepEqual(expectStatus(await request(path, { token }), 200).task, done);
      assert.deepEqual(expectStatus(await request(historyPath, { token }), 200), history);
    },
  );
}
