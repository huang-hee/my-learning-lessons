import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  openapi,
  requestMedia,
  resolveReference,
  responseMedia,
  validateJson,
} from './openapi-support.mjs';

const overview = '/v1/enterprise';
const connect = '/v1/enterprise/connect';
const receipts = '/v1/enterprise/receipts';
const replay = '/v1/enterprise/receipts/{eventId}/replay';
const webhook = '/v1/webhooks/enterprise';

test('五个企业操作的请求和成功响应示例符合公开契约', () => {
  for (const [path, method, statuses] of [
    [overview, 'get', [200]],
    [connect, 'post', [200]],
    [receipts, 'post', [200, 201]],
    [replay, 'post', [200]],
    [webhook, 'post', [200]],
  ]) {
    if (method === 'post') {
      const media = requestMedia(path, method);
      assert.equal(validateJson(media, media.example), null);
    }
    for (const status of statuses) {
      const media = responseMedia(path, method, status);
      const examples =
        media.example === undefined
          ? Object.values(media.examples).map(({ value }) => value)
          : [media.example];
      assert.ok(examples.length > 0);
      for (const example of examples) assert.equal(validateJson(media, example), null);
    }
  }
});

test('三个业务写操作要求幂等键，Webhook 使用独立的签名头', () => {
  assert.deepEqual(openapi.security, [{ bearerAuth: [] }]);
  for (const path of [connect, receipts, replay]) {
    const operation = openapi.paths[path].post;
    assert.equal(operation.security, undefined);
    const key = operation.parameters
      .map(resolveReference)
      .find(({ name }) => name === 'Idempotency-Key');
    assert.ok(key?.required);
    assert.equal(validateJson(key, 'enterprise action 1'), null);
    assert.ok(validateJson(key, ' '));
    assert.ok(validateJson(key, 'x'.repeat(256)));
  }

  const operation = openapi.paths[webhook].post;
  assert.deepEqual(operation.security, [{ enterpriseWebhookSignature: [] }]);
  assert.equal(
    openapi.components.securitySchemes.enterpriseWebhookSignature.name,
    'X-Webhook-Signature',
  );
  const [timestamp] = operation.parameters;
  assert.equal(timestamp.name, 'X-Webhook-Timestamp');
  assert.ok(timestamp.required);
  assert.equal(validateJson(timestamp, '1778058000'), null);
  assert.ok(validateJson(timestamp, '1778058000Z'));
  assert.ok(validateJson(timestamp, '01778058000'));
  assert.equal(resolveReference(operation.responses[401]).headers['WWW-Authenticate'], undefined);
  for (const [status, code] of [
    [400, 'invalid_request'],
    [401, 'unauthorized'],
    [404, 'not_found'],
    [408, 'timeout'],
    [409, 'invalid_request'],
    [413, 'invalid_request'],
    [500, 'internal_error'],
    [503, 'upstream_unavailable'],
    [504, 'timeout'],
  ]) {
    assert.equal(
      validateJson(responseMedia(webhook, 'post', status), {
        error: {
          code,
          message: '请求失败',
          requestId: 'request_webhook',
          retryable: status >= 500,
        },
      }),
      null,
    );
  }
});

test('创建和重放只接受公开表单字段，runId 必须显式提供', () => {
  const creation = requestMedia(receipts, 'post');
  for (const overrides of [
    { runId: undefined },
    { runId: 'bad.id' },
    { ticketId: 'WO-1001' },
    { scenario: 'timeout_once' },
    { decision: 'approved' },
  ]) {
    assert.ok(validateJson(creation, { ...creation.example, ...overrides }));
  }
  assert.equal(validateJson(creation, { ...creation.example, runId: 'run_demo' }), null);
  const retry = requestMedia(replay, 'post');
  assert.ok(validateJson(retry, { ...retry.example, eventId: 'injected' }));
  assert.ok(validateJson(retry, { ...retry.example, deliveryId: null }));
});

test('企业回执独立表达企业决策、本地状态和各轮投递状态', () => {
  const media = responseMedia(replay, 'post', 200);
  const { receipt } = media.example;
  const [first, second] = receipt.deliveries;
  assert.equal(first.deliveryId, requestMedia(replay, 'post').example.deliveryId);
  assert.equal(first.status, 'dead_letter');
  assert.equal(first.attempts.length, 3);
  assert.notEqual(second.deliveryId, first.deliveryId);
  assert.equal(second.round, first.round + 1);
  assert.deepEqual(second.attempts, []);
  for (const overrides of [
    { localStatus: undefined },
    { localStatus: 'APPROVED' },
    { decision: 'pending' },
    { deliveries: [{ ...first, round: 0 }] },
    { deliveries: [{ ...second, status: 'approved' }] },
    { createdAt: '2026-05-06T17:00:00+08:00' },
    { accessToken: 'injected' },
  ]) {
    assert.ok(validateJson(media, { receipt: { ...receipt, ...overrides } }));
  }
});

test('签名 Webhook 只接受声明的字段和安全标识', () => {
  const media = requestMedia(webhook, 'post');
  for (const overrides of [
    { attempt: 0 },
    { round: 1.5 },
    { tenantId: '' },
    { subjectId: '  ' },
    { nonce: undefined },
    { traceId: '0'.repeat(32) },
    { deliveryId: 'id/with/slash' },
    { eventId: 'a'.repeat(129) },
    { localStatus: 'approved' },
  ]) {
    assert.ok(validateJson(media, { ...media.example, ...overrides }));
  }
  assert.ok(validateJson(responseMedia(webhook, 'post', 200), { duplicate: 'true' }));
});
