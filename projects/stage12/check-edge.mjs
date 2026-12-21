import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createProcessFixture, startMockServices, testAudience } from './edge-test-fixtures.mjs';

const previewPath = '/v1/runs/preview';
const allowedOrigin = 'https://stage12.example.test';
const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const rateWindowSeconds = 3600;
const targetDir = resolve(
  process.env.CARGO_TARGET_DIR || join(import.meta.dirname, 'target', 'edge-http'),
);
const reportPath = process.env.EDGE_JUNIT_PATH
  ? resolve(process.env.EDGE_JUNIT_PATH)
  : join(await mkdtemp(join(tmpdir(), 'stage12-edge-')), 'junit.xml');
const results = [];
const controller = new AbortController();
const { signal } = controller;
const processes = createProcessFixture(signal);
const onInterrupt = () => controller.abort();
process.once('SIGINT', onInterrupt);
process.once('SIGTERM', onInterrupt);

let mocks;
let bff;
let sidecar;
let edge;
let edgeBinary;
let edgeEnv;
const apiKey = randomBytes(24).toString('hex');
const demoKey = randomBytes(24).toString('hex');
const bffToken = randomBytes(24).toString('hex');
const webhookSecret = randomBytes(24).toString('hex');

function fetchLocal(base, path, options) {
  return fetch(base + path, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    redirect: 'error',
  });
}

async function request(base, path, options) {
  const response = await fetchLocal(base, path, options);
  const body = await response.json().catch((cause) => {
    throw new Error(`${path} 返回 HTTP ${response.status}，响应体不是 JSON`, { cause });
  });
  return { status: response.status, headers: response.headers, body };
}

function preview(token, headers, path = previewPath) {
  return request(edge.address, path, {
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...headers },
  });
}

function webhookSignature(body, issuedAt) {
  return createHmac('sha256', webhookSecret).update(`${issuedAt}.${body}`).digest('hex');
}

async function webhookStatus(body, issuedAt, signature) {
  const response = await fetchLocal(sidecar.address, '/internal/webhook/verify', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-timestamp': String(issuedAt),
      'x-webhook-signature': `sha256=${signature}`,
    },
    body,
  });
  await response.body?.cancel();
  return response.status;
}

function expectError(response, status, code, retryable) {
  assert.equal(response.status, status);
  const { error } = response.body;
  assert.equal(error.code, code);
  assert.equal(error.retryable, retryable);
  assert.ok(error.message.trim());
  assert.ok(error.requestId);
  assert.equal(error.requestId, response.headers.get('x-request-id'));
  return error;
}

async function check(name, action) {
  const start = performance.now();
  let failure;
  try {
    signal.throwIfAborted();
    await action();
    console.log(`通过 ${name}`);
  } catch (error) {
    failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.error(`失败 ${name}\n${failure}`);
  }
  results.push({ name, seconds: (performance.now() - start) / 1000, failure });
  return failure === undefined;
}

async function start() {
  const projects = dirname(import.meta.dirname);
  const sidecarBinary = await processes.build(
    join(projects, 'edge-policy-rust'),
    'policy-sidecar',
    targetDir,
  );
  edgeBinary = await processes.build(
    join(projects, 'edge-gateway', 'rust'),
    'edge-gateway-rust',
    targetDir,
  );
  sidecar = await processes.start(sidecarBinary, {
    POLICY_HOST: '127.0.0.1',
    POLICY_PORT: '0',
    ALLOWED_ORIGINS: allowedOrigin,
    POLICY_RATE_LIMIT: '2',
    POLICY_RATE_WINDOW_SECONDS: String(rateWindowSeconds),
    POLICY_WEBHOOK_SECRET: webhookSecret,
  });
  mocks = await startMockServices(sidecar.address);
  bff = createServer((incoming, response) => {
    incoming.resume();
    response.setHeader('content-type', 'application/json');
    const encodedContext = incoming.headers['x-edge-context'];
    if (incoming.headers['x-edge-token'] !== bffToken || typeof encodedContext !== 'string') {
      response.writeHead(401).end('{}');
      return;
    }
    const context = Buffer.from(encodedContext, 'base64url').toString();
    response.end(
      JSON.stringify({
        context: JSON.parse(context),
        method: incoming.method,
        path: incoming.url,
        passedClientIdentity: [
          'authorization',
          'x-tenant-id',
          'x-stage12-tenant',
          'x-subject-id',
        ].some((name) => Object.hasOwn(incoming.headers, name)),
      }),
    );
  });
  const bffListening = once(bff, 'listening');
  bff.listen(0, '127.0.0.1');
  await bffListening;
  edgeEnv = {
    HOST: '127.0.0.1',
    PORT: '0',
    API_KEYS: apiKey,
    G2_DEMO_KEY: demoKey,
    BFF_URL: `http://127.0.0.1:${bff.address().port}`,
    BFF_INTERNAL_TOKEN: bffToken,
    OIDC_ISSUER: mocks.issuer,
    OIDC_AUDIENCE: testAudience,
    OIDC_JWKS_URL: mocks.jwksUrl,
    POLICY_TIMEOUT_MS: '500',
    POLICY_MAX_IN_FLIGHT: '32',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  edge = await processes.start(edgeBinary, { ...edgeEnv, POLICY_URL: mocks.policyUrl });
}

async function matrix() {
  await check('两个服务的健康端点公开可用', async () => {
    for (const service of [edge, sidecar]) {
      const response = await request(service.address, '/healthz');
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { status: 'ok' });
    }
  });

  await check('缺少或提交无效 Bearer 凭据时返回 401', async () => {
    const calls = mocks.state.policyRequests.length;
    const invalidBearer = 'invalid-bearer-fixture';
    const requestId = 'req-unauthorized';
    const headers = { 'x-request-id': requestId };
    for (const credential of [undefined, invalidBearer]) {
      const response = await preview(credential, headers);
      assert.equal(expectError(response, 401, 'unauthorized', false).requestId, requestId);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    }
    assert.equal(mocks.state.policyRequests.length, calls);
  });

  await check('JWT 同一 kid 命中缓存，JWKS 暂时不可用时仍接受有效令牌', async () => {
    const oldToken = mocks.token();
    const calls = mocks.state.jwksRequests;
    const first = await preview(oldToken, {}, '/v1/edge-context');
    assert.equal(first.status, 200);
    assert.equal(first.body.tenant_id, 'tenant-demo');
    assert.equal(first.body.method, 'oidc');
    assert.equal(mocks.state.jwksRequests, calls + 1);

    mocks.state.jwksAvailable = false;
    try {
      const cached = await preview(oldToken, {}, '/v1/edge-context');
      assert.equal(cached.status, 200);
      assert.equal(mocks.state.jwksRequests, calls + 1);
    } finally {
      mocks.state.jwksAvailable = true;
    }
  });

  await check('新 kid 触发 JWKS 刷新，重放已移除 kid 的旧 JWT 返回 401', async () => {
    const oldToken = mocks.token();
    assert.equal((await preview(oldToken, {}, '/v1/edge-context')).status, 200);
    const calls = mocks.state.jwksRequests;
    mocks.publish('key-2');
    const newToken = mocks.token({}, 'key-2');
    assert.equal((await preview(newToken, {}, '/v1/edge-context')).status, 200);
    assert.equal(mocks.state.jwksRequests, calls + 1);
    assert.equal((await preview(newToken, {}, '/v1/edge-context')).status, 200);
    assert.equal(mocks.state.jwksRequests, calls + 1);
    expectError(await preview(oldToken), 401, 'unauthorized', false);
  });

  await check('错误 Audience 的有效签名 JWT 返回 401', async () => {
    const calls = mocks.state.policyRequests.length;
    const token = mocks.token({ aud: 'other-workbench' }, 'key-2');
    expectError(await preview(token), 401, 'unauthorized', false);
    assert.equal(mocks.state.policyRequests.length, calls);
  });

  await check('缺少 runs:read 的 JWT 返回 403，客户端 scope 请求头无效', async () => {
    const token = mocks.token({ tenant_id: 'tenant-scope', scope: 'runs:write' }, 'key-2');
    const response = await preview(token, { 'x-scopes': 'runs:read' });
    const error = expectError(response, 403, 'policy_denied', false);
    assert.equal(error.details.policyCode, 'insufficient_scope');
    const entry = mocks.state.policyRequests.at(-1);
    assert.deepEqual(entry.body.context.scopes, ['runs:write']);
    assert.equal(entry.response.body.code, 'insufficient_scope');
  });

  await check('策略和审计沿用签名身份、请求 ID 和 Trace，客户端租户和主体头无效', async () => {
    const token = mocks.token({}, 'key-2');
    const audit = {
      requestId: 'req-traced',
      tenantId: 'tenant-demo',
      subjectId: 'user-demo',
      traceparent,
    };
    const response = await preview(
      token,
      {
        'x-request-id': audit.requestId,
        'x-tenant-id': 'tenant-other',
        'x-subject-id': 'user-other',
        traceparent,
        Origin: allowedOrigin,
      },
      `${previewPath}?tenantId=tenant-other`,
    );
    const context = { ...audit, scopes: ['runs:read'] };
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, context);
    assert.equal(response.headers.get('x-request-id'), audit.requestId);
    assert.equal(response.headers.get('traceparent'), traceparent);

    const entry = mocks.state.policyRequests.at(-1);
    assert.equal(entry.hasAuthorization, false);
    assert.equal(entry.body.operation, 'runs.read');
    assert.deepEqual(entry.body.context, context);
    assert.equal(entry.body.resource.tenantId, audit.tenantId);
    assert.equal(entry.body.request.origin, allowedOrigin);
    assert.equal(entry.body.request.method, 'GET');
    assert.equal(entry.body.request.path, previewPath);
    assert.equal(entry.response.body.decision, 'allow');
    assert.deepEqual(entry.response.body.audit, audit);
  });

  await check('有效 API Key 可以预览，禁止的 Origin 被边车拒绝', async () => {
    const allowed = await preview(apiKey);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.tenantId, 'api-key');
    assert.ok(allowed.body.scopes.includes('runs:read'));

    const token = mocks.token({ tenant_id: 'tenant-origin' }, 'key-2');
    const rejected = await preview(token, { Origin: 'https://outside.example.test' });
    const error = expectError(rejected, 403, 'policy_denied', false);
    assert.equal(error.details.policyCode, 'origin_denied');
  });

  await check('演示身份可发现和切换两租户，普通 API Key 及陌生租户受限', async () => {
    const discovered = await preview(demoKey, undefined, '/v1/tenants');
    assert.equal(discovered.status, 200);
    assert.equal(discovered.headers.get('cache-control'), 'no-store');
    assert.deepEqual(discovered.body, {
      tenants: [
        { id: 'g2-demo', name: '晴川商旅', canWrite: true },
        { id: 'g7-demo', name: '海岬商贸', canWrite: true },
      ],
      defaultTenantId: 'g2-demo',
    });
    const selected = await preview(demoKey, { 'X-Stage12-Tenant': 'g7-demo' });
    assert.equal(selected.status, 200);
    assert.equal(selected.body.tenantId, 'g7-demo');
    assert.equal((await preview(demoKey, undefined, '/v1/edge-context')).body.tenant_id, 'g2-demo');
    assert.equal(mocks.state.policyRequests.at(-1).response.body.audit.tenantId, 'g7-demo');
    for (const [token, tenant] of [
      [apiKey, 'g7-demo'],
      [demoKey, 'outside-tenant'],
    ]) {
      const denied = await preview(token, { 'X-Stage12-Tenant': tenant });
      assert.equal(
        expectError(denied, 403, 'policy_denied', false).details.policyCode,
        'tenant_not_allowed',
      );
    }
    expectError(
      await preview(demoKey, { 'X-Stage12-Tenant': 'g2-demo,g7-demo' }),
      400,
      'invalid_request',
      false,
    );
  });

  await check('OIDC 签名的额外租户使用独立权限，重复或伪造授权不生效', async () => {
    const tenant_memberships = [
      { tenant_id: 'signed-reader', name: '只读团队', scopes: ['runs:read'] },
    ];
    const token = mocks.token(
      { tenant_id: 'signed-writer', scope: 'runs:read runs:write', tenant_memberships },
      'key-2',
    );
    const discovered = await preview(token, undefined, '/v1/tenants');
    assert.equal(discovered.status, 200);
    assert.deepEqual(discovered.body, {
      tenants: [
        { id: 'signed-writer', name: 'signed-writer', canWrite: true },
        { id: 'signed-reader', name: '只读团队', canWrite: false },
      ],
      defaultTenantId: 'signed-writer',
    });
    const reader = await preview(token, { 'X-Stage12-Tenant': 'signed-reader' }, '/v1/workspaces');
    assert.equal(reader.status, 200);
    assert.deepEqual(reader.body.context.scopes, ['runs:read']);
    const denied = await request(edge.address, '/v1/workspaces', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Stage12-Tenant': 'signed-reader',
        'x-scopes': 'runs:write',
      },
    });
    assert.equal(
      expectError(denied, 403, 'policy_denied', false).details.policyCode,
      'insufficient_scope',
    );

    const single = mocks.token({ tenant_id: 'signed-writer' }, 'key-2');
    const forgedHeaders = {
      'X-Stage12-Tenant': 'signed-reader',
      'x-tenant-memberships': JSON.stringify([{ ...tenant_memberships[0], name: 'reader' }]),
    };
    assert.equal(
      expectError(await preview(single, forgedHeaders), 403, 'policy_denied', false).details
        .policyCode,
      'tenant_not_allowed',
    );
    const duplicate = mocks.token({ tenant_id: 'signed-reader', tenant_memberships }, 'key-2');
    expectError(await preview(duplicate), 401, 'unauthorized', false);
  });

  await check('默认租户不可读时目录仍能发现可读租户，业务请求保持凭据默认身份', async () => {
    const token = mocks.token(
      {
        tenant_id: 'directory-default',
        scope: 'runs:write',
        tenant_memberships: [
          { tenant_id: 'directory-write-only', name: '不可读', scopes: ['runs:write'] },
          { tenant_id: 'directory-reader', name: '可读', scopes: ['runs:read'] },
          { tenant_id: 'directory-writer', name: '可读写', scopes: ['runs:read', 'runs:write'] },
        ],
      },
      'key-2',
    );
    const discovered = await preview(token, undefined, '/v1/tenants');
    assert.equal(discovered.status, 200);
    assert.deepEqual(discovered.body, {
      tenants: [
        { id: 'directory-reader', name: '可读', canWrite: false },
        { id: 'directory-writer', name: '可读写', canWrite: true },
      ],
      defaultTenantId: 'directory-default',
    });
    assert.equal(mocks.state.policyRequests.at(-1).body.context.tenantId, 'directory-reader');

    const defaultBusiness = await preview(token, undefined, '/v1/workspaces');
    assert.equal(
      expectError(defaultBusiness, 403, 'policy_denied', false).details.policyCode,
      'insufficient_scope',
    );
    assert.equal(mocks.state.policyRequests.at(-1).body.context.tenantId, 'directory-default');

    const selectedBusiness = await preview(
      token,
      { 'X-Stage12-Tenant': 'directory-reader' },
      '/v1/workspaces',
    );
    assert.equal(selectedBusiness.status, 200);
    assert.equal(selectedBusiness.body.context.tenantId, 'directory-reader');

    const explicitUnreadable = await preview(
      token,
      { 'X-Stage12-Tenant': 'directory-write-only' },
      '/v1/tenants',
    );
    assert.equal(
      expectError(explicitUnreadable, 403, 'policy_denied', false).details.policyCode,
      'insufficient_scope',
    );
    const allUnreadable = mocks.token(
      { tenant_id: 'directory-all-unreadable', scope: 'runs:write' },
      'key-2',
    );
    const denied = await preview(allUnreadable, undefined, '/v1/tenants');
    assert.equal(
      expectError(denied, 403, 'policy_denied', false).details.policyCode,
      'insufficient_scope',
    );
  });

  await check('工作区、Agent 项目和实时票据路由转发受信租户上下文', async () => {
    const routes = [
      ['POST', '/v1/workspaces', 'workspaces', 'runs.create'],
      ['GET', '/v1/agent-projects?workspaceId=workspace-demo', 'agent-projects', 'runs.read'],
      ['POST', '/v1/agent-projects', 'agent-projects', 'runs.create'],
      ['POST', '/v1/agent-projects/project-demo/draft', 'agent-projects', 'runs.create'],
      ['POST', '/v1/agent-projects/project-demo/publish', 'agent-projects', 'runs.create'],
      ['POST', '/v1/agent-projects/project-demo/rollback', 'agent-projects', 'runs.create'],
      ['POST', '/v1/tickets', 'tickets', 'runs.read'],
    ];
    for (const [index, [method, path, type, operation]] of routes.entries()) {
      const tenant = `selected-route-${index}`;
      const token = mocks.token(
        {
          tenant_memberships: [
            { tenant_id: tenant, name: tenant, scopes: ['runs:read', 'runs:write'] },
          ],
        },
        'key-2',
      );
      const response = await request(edge.address, path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Stage12-Tenant': tenant,
          'x-tenant-id': 'forged',
          'x-subject-id': 'forged',
          'x-edge-token': 'forged',
          'x-edge-context': Buffer.from(JSON.stringify({ tenantId: 'forged' })).toString(
            'base64url',
          ),
        },
      });
      assert.equal(response.status, 200, `${method} ${path}`);
      assert.equal(response.body.method, method);
      assert.equal(response.body.path, path);
      assert.equal(response.body.context.tenantId, tenant);
      assert.equal(response.body.context.subjectId, 'user-demo');
      assert.equal(response.body.passedClientIdentity, false);
      const policy = mocks.state.policyRequests.at(-1);
      assert.equal(policy.body.operation, operation);
      assert.equal(policy.body.resource.type, type);
      assert.equal(policy.body.resource.tenantId, tenant);
    }
  });

  await check('真实边车限流返回 429，Edge 透传 Retry-After', async () => {
    const token = mocks.token({ tenant_id: 'tenant-rate' }, 'key-2');
    // 固定窗口可能在前三次请求之间翻转，因此给新的窗口留下两次通过额度。
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await preview(token);
      if (response.status === 200) continue;
      expectError(response, 429, 'rate_limited', true);
      const policy = mocks.state.policyRequests.at(-1).response;
      assert.equal(policy.status, 429);
      const seconds = policy.body.retryAfterSeconds;
      assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= rateWindowSeconds);
      assert.equal(response.headers.get('retry-after'), String(seconds));
      assert.ok(attempt >= 2, '限流前至少允许额度内的两次请求');
      return;
    }
    assert.fail('超过策略配额后没有返回 429');
  });

  await check('边车收到请求却迟迟未回应时返回 504', async () => {
    const calls = mocks.state.policyRequests.length;
    mocks.state.policyStalled = true;
    try {
      expectError(await preview(apiKey), 504, 'timeout', true);
      assert.equal(mocks.state.policyRequests.length, calls + 1);
    } finally {
      mocks.state.policyStalled = false;
    }
  });

  await check('真实边车拒绝 Webhook 改动、重复递送和超出时间窗口的签名', async () => {
    const issuedAt = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ event: 'example.received', id: 'evt-1' });
    const modifiedBody = body.replace('evt-1', 'evt-2');
    const signature = webhookSignature(body, issuedAt);
    assert.equal(await webhookStatus(modifiedBody, issuedAt, signature), 401);
    assert.equal(await webhookStatus(body, issuedAt, signature), 200);
    assert.equal(await webhookStatus(body, issuedAt, signature), 409);
    assert.equal(await webhookStatus(body, issuedAt, signature.toUpperCase()), 409);
    assert.equal(await webhookStatus(modifiedBody, issuedAt, signature), 401);
    const expired = issuedAt - 301;
    assert.equal(await webhookStatus(body, expired, webhookSignature(body, expired)), 401);
  });

  await check('边车进程退出时预览失败关闭，Edge 健康端点仍可用', async () => {
    await sidecar.stop();
    const response = await preview(apiKey);
    expectError(response, 503, 'upstream_unavailable', true);
    assert.equal((await request(edge.address, '/healthz')).status, 200);
  });

  await check('缺少 POLICY_URL 时预览返回 503', async () => {
    await edge.stop();
    edge = await processes.start(edgeBinary, { ...edgeEnv, POLICY_URL: '' });
    const response = await preview(apiKey);
    expectError(response, 503, 'upstream_unavailable', true);
  });
}

function escapeXml(value) {
  return value
    .replace(/\p{Cc}/gu, (char) => ('\t\n\r'.includes(char) ? char : ''))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function writeReport() {
  const failures = results.filter(({ failure }) => failure !== undefined).length;
  const time = results.reduce((sum, result) => sum + result.seconds, 0).toFixed(3);
  const cases = results.map(({ name, seconds, failure }) => {
    const details = failure === undefined ? '' : `<failure>${escapeXml(failure)}</failure>`;
    return `    <testcase classname="stage12.edge" name="${escapeXml(name)}" time="${seconds.toFixed(3)}">${details}</testcase>`;
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites>',
    `  <testsuite name="Stage 12 Edge HTTP" tests="${results.length}" failures="${failures}" time="${time}">`,
    ...cases,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, xml);
  console.log(`JUnit ${reportPath}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

console.log('构建 Edge Gateway 与 Policy Sidecar（cargo build --locked）');
try {
  if (await check('构建并启动本机服务', start)) await matrix();
} finally {
  const cleanup = await Promise.allSettled([
    processes.close(),
    mocks?.close(),
    bff &&
      new Promise((done, reject) => {
        bff.close((error) => (error ? reject(error) : done()));
        bff.closeAllConnections();
      }),
  ]);
  for (const result of cleanup) {
    if (result.status === 'rejected') {
      results.push({ name: '清理本机服务', seconds: 0, failure: String(result.reason) });
    }
  }
  process.removeListener('SIGINT', onInterrupt);
  process.removeListener('SIGTERM', onInterrupt);
  await writeReport();
}
