import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestMedia, responseMedia, validateJson, validateSchema } from './openapi-support.mjs';

const badKeys = ['', ' ', 'a'.repeat(256), '重试', 'a\n'];

test('幂等记录由租户、主体和键三者确定，缺少任何一项都不合格', () => {
  const record = {
    tenantId: 'g2-demo',
    subjectId: 'user-lin',
    idempotencyKey: 'submit-1',
    requestHash: 'a'.repeat(64),
  };
  assert.equal(validateSchema('idempotency', record), null);
  assert.equal(validateSchema('idempotency', { ...record, idempotencyKey: '~'.repeat(255) }), null);
  for (const field of Object.keys(record)) {
    const rest = Object.fromEntries(Object.entries(record).filter(([name]) => name !== field));
    assert.ok(validateSchema('idempotency', rest), field);
  }
  for (const idempotencyKey of badKeys) {
    assert.ok(validateSchema('idempotency', { ...record, idempotencyKey }), idempotencyKey);
  }
  assert.ok(validateSchema('idempotency', { ...record, subjectId: '' }));
});

test('请求上下文的可选字段可以省略，出现时须合格', () => {
  const context = {
    requestId: 'req-1',
    tenantId: 'g2-demo',
    subjectId: 'user-lin',
    scopes: ['runs:read', 'runs:write'],
  };
  assert.equal(validateSchema('request-context', context), null);
  assert.equal(
    validateSchema('request-context', {
      ...context,
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      runId: 'run-1',
      idempotencyKey: 'submit-1',
      credentialExpiresAt: 1_800_000_000,
    }),
    null,
  );
  for (const idempotencyKey of badKeys) {
    assert.ok(validateSchema('request-context', { ...context, idempotencyKey }), idempotencyKey);
  }
  for (const change of [
    { subjectId: undefined },
    { scopes: 'runs:read' },
    { credentialExpiresAt: 1.5 },
    { role: 'admin' },
  ]) {
    const value = JSON.parse(JSON.stringify({ ...context, ...change }));
    assert.ok(validateSchema('request-context', value), JSON.stringify(change));
  }
});

test('主体编号在请求上下文、幂等记录和企业 Webhook 里是同一条规则', () => {
  const webhook = requestMedia('/v1/webhooks/enterprise', 'post');
  const checks = {
    'request-context': (subjectId) =>
      validateSchema('request-context', {
        requestId: 'req-1',
        tenantId: 'g2-demo',
        subjectId,
        scopes: ['runs:read'],
      }),
    idempotency: (subjectId) =>
      validateSchema('idempotency', {
        tenantId: 'g2-demo',
        subjectId,
        idempotencyKey: 'submit-1',
        requestHash: 'a'.repeat(64),
      }),
    webhook: (subjectId) => validateJson(webhook, { ...webhook.example, subjectId }),
  };
  const accepted = [
    'a',
    'a'.repeat(127),
    'a'.repeat(128),
    '🧳'.repeat(128),
    'e\u0301'.repeat(64),
    'auth0|abc',
    '张三 (运营)',
  ];
  const rejected = [
    '',
    'a'.repeat(129),
    '🧳'.repeat(129),
    // 组合字符按码点计：看上去 65 个字，实际 130 个码点
    'e\u0301'.repeat(65),
    ' ',
    '\u3000',
    ' \t\n',
    ' user',
    'user ',
    'user\n',
    '\u00a0user',
    'user\u3000',
    'us\ner',
    'us\u0085er',
    'us\u00ader',
    'us\u061cer',
    'us\u200ber',
    'us\u2028er',
    'us\u202eer',
    'us\u2066er',
    '\ufeffuser',
    'us\ud800er',
  ];
  for (const [name, check] of Object.entries(checks)) {
    for (const value of accepted) {
      assert.equal(check(value), null, `${name} 应接受 ${JSON.stringify(value)}`);
    }
    for (const value of rejected) {
      assert.ok(check(value), `${name} 应拒绝 ${JSON.stringify(value)}`);
    }
  }
});

test('租户编号在各份 Schema 里是同一条规则', () => {
  const webhook = requestMedia('/v1/webhooks/enterprise', 'post');
  const tenants = responseMedia('/v1/tenants', 'get', 200);
  const checks = {
    'request-context': (tenantId) =>
      validateSchema('request-context', {
        requestId: 'req-1',
        tenantId,
        subjectId: 'user-lin',
        scopes: ['runs:read'],
      }),
    idempotency: (tenantId) =>
      validateSchema('idempotency', {
        tenantId,
        subjectId: 'user-lin',
        idempotencyKey: 'submit-1',
        requestHash: 'a'.repeat(64),
      }),
    'event-envelope': (tenantId) =>
      validateSchema('event-envelope', {
        version: 1,
        eventId: 'event-1',
        eventType: 'run.created',
        seq: 1,
        occurredAt: '2026-01-01T00:00:00.000Z',
        requestId: 'req-1',
        runId: 'run-1',
        tenantId,
        data: {},
      }),
    webhook: (tenantId) => validateJson(webhook, { ...webhook.example, tenantId }),
    tenants: (id) =>
      validateJson(tenants, {
        tenants: [{ id, name: '晴川商旅', canWrite: true }],
        defaultTenantId: id,
      }),
  };
  const accepted = ['a', '!', '~', 'legacy/default', 'a'.repeat(127), 'a'.repeat(128)];
  const rejected = [
    '',
    'a'.repeat(129),
    ' ',
    ' acme',
    'acme ',
    'legacy default',
    'acme,beta',
    '租户',
    'ａcme',
    'e\u0301',
    'ac\tme',
    'acme\n',
    'ac\u0000me',
    'ac\u007fme',
    'ac\u200bme',
  ];
  for (const [name, check] of Object.entries(checks)) {
    for (const value of accepted) {
      assert.equal(check(value), null, `${name} 应接受 ${JSON.stringify(value)}`);
    }
    for (const value of rejected) {
      assert.ok(check(value), `${name} 应拒绝 ${JSON.stringify(value)}`);
    }
  }
});
