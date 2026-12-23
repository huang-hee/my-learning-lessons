import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createProcessFixture,
  policyPath,
  startMockServices,
  testAudience,
  unusableKeys,
} from './edge-test-fixtures.mjs';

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
let sidecarBinary;
let sidecarEnv;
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

/** 另起一个 Edge：缓存是空的，配置可以单独改，用完就停。 */
async function withEdge(environment, action) {
  const instance = await processes.start(edgeBinary, {
    ...edgeEnv,
    POLICY_URL: mocks.policyUrl,
    ...environment,
  });
  try {
    await action(instance.address, instance);
  } finally {
    await instance.stop();
  }
}

function get(base, path, token) {
  return request(base, path, { headers: { Authorization: `Bearer ${token}` } });
}

/** 把请求行原样写进连接。fetch 会先规整地址，发不出 `//`、`/a/../b` 这样的请求目标。 */
function rawStatus(base, target, token, method = 'GET') {
  const { hostname, port } = new URL(base);
  return new Promise((done, reject) => {
    const socket = connect(Number(port), hostname);
    let reply = '';
    socket.setEncoding('latin1').setTimeout(6000, () => {
      socket.destroy(new Error(`${method} ${target} 没有收到响应`));
    });
    socket.on('data', (chunk) => (reply += chunk));
    socket.once('error', reject);
    socket.once('close', () => done(Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1] ?? 0)));
    const authorization = token ? `Authorization: Bearer ${token}\r\n` : '';
    socket.write(
      `${method} ${target} HTTP/1.1\r\nHost: edge\r\n${authorization}Connection: close\r\n\r\n`,
    );
  });
}

/** 直接问边车，绕过 Edge：检查边车自己是否拒绝无效的身份。 */
async function policyDecision(context, resource = {}) {
  const response = await fetchLocal(sidecar.address, policyPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'runs.read',
      resource: { type: 'runs', id: 'list', tenantId: context.tenantId, ...resource },
      context: {
        requestId: 'req-identity',
        subjectId: 'user-demo',
        scopes: ['runs:read'],
        ...context,
      },
      request: { method: 'GET', path: '/v1/runs' },
    }),
  });
  const text = await response.text();
  return { status: response.status, body: response.status === 422 ? text : JSON.parse(text) };
}

/** 从进程输出里挑出结构化日志。 */
function logLines(instance) {
  return instance
    .output()
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
}

async function failureLog(instance, requestId) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const found = logLines(instance).filter((line) => line.requestId === requestId);
    if (found.length > 0) {
      assert.equal(found.length, 1, `${requestId} 只应当有一条日志`);
      const [line] = found;
      assert.ok(Number.isInteger(line.time) && Number.isInteger(line.durationMs));
      assert.ok(line.msg && line.err);
      return line;
    }
    await delay(20);
  }
  assert.fail(`没有 ${requestId} 的日志\n${instance.output()}`);
}

/** 用原始连接建立 WebSocket，返回连接关闭的时刻。 */
async function openWebSocket(base, ticket) {
  const { hostname, port } = new URL(base);
  const socket = connect(Number(port), hostname);
  socket.on('error', () => {});
  const closed = once(socket, 'close').then(() => performance.now());
  socket.write(
    `GET /v1/ws?ticket=${ticket} HTTP/1.1\r\nHost: edge\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
      'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
  );
  const [reply] = await once(socket, 'data');
  assert.match(String(reply), /^HTTP\/1\.1 101 /);
  return { closed };
}

async function exitCode(instance) {
  const [code, reason] = await instance.closed;
  return reason ?? code;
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
  sidecarBinary = await processes.build(
    join(projects, 'edge-policy-rust'),
    'policy-sidecar',
    targetDir,
  );
  edgeBinary = await processes.build(
    join(projects, 'edge-gateway', 'rust'),
    'edge-gateway-rust',
    targetDir,
  );
  sidecarEnv = {
    POLICY_HOST: '127.0.0.1',
    POLICY_PORT: '0',
    ALLOWED_ORIGINS: allowedOrigin,
    POLICY_RATE_LIMIT: '2',
    POLICY_SUBJECT_RATE_LIMIT: '2',
    POLICY_RATE_WINDOW_SECONDS: String(rateWindowSeconds),
    POLICY_WEBHOOK_SECRET: webhookSecret,
  };
  sidecar = await processes.start(sidecarBinary, sidecarEnv);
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
  // 接受升级后一直开着连接，用来观察 Edge 停机时怎样处理长连接
  bff.on('upgrade', (incoming, socket) => {
    socket.on('error', () => {}).resume();
    socket.on('end', () => socket.end());
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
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

  await check('签名正确但声明无效，或签名、算法不对的 JWT 都返回 401', async () => {
    const calls = mocks.state.policyRequests.length;
    const now = Math.floor(Date.now() / 1000);
    const valid = mocks.token({}, 'key-2');
    const [header, payload, signature] = valid.split('.');
    const hs256 = Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'key-2' })).toString('base64url');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), sub: 'boss' }),
    ).toString('base64url');
    const rejected = {
      已过期: mocks.token({ exp: now - 120 }, 'key-2'),
      缺少过期时间: mocks.token({ exp: undefined }, 'key-2'),
      尚未生效: mocks.token({ nbf: now + 600 }, 'key-2'),
      签发方不对: mocks.token({ iss: 'https://other.example.test' }, 'key-2'),
      缺少租户: mocks.token({ tenant_id: undefined }, 'key-2'),
      空的租户: mocks.token({ tenant_id: '' }, 'key-2'),
      租户只有空白: mocks.token({ tenant_id: ' \t\u3000' }, 'key-2'),
      租户只有不可见字符: mocks.token({ tenant_id: '\ufeff\u200b' }, 'key-2'),
      租户首尾有空白: mocks.token({ tenant_id: 'tenant-demo ' }, 'key-2'),
      租户是全角字符: mocks.token({ tenant_id: 'ｔenant-demo' }, 'key-2'),
      租户不是字符串: mocks.token({ tenant_id: null }, 'key-2'),
      空的主体: mocks.token({ sub: ' ' }, 'key-2'),
      主体首尾有空白: mocks.token({ sub: 'user-demo\n' }, 'key-2'),
      主体里有不可见字符: mocks.token({ sub: 'user\u200b-demo' }, 'key-2'),
      空的权限: mocks.token({ scope: undefined, scopes: ['runs:read', ''] }, 'key-2'),
      载荷被改过: [header, forged, signature].join('.'),
      算法换成对称的: [hs256, payload, signature].join('.'),
    };
    for (const [reason, token] of Object.entries(rejected)) {
      const response = await preview(token);
      assert.equal(response.status, 401, reason);
      expectError(response, 401, 'unauthorized', false);
    }
    assert.equal(mocks.state.policyRequests.length, calls);
  });

  await check('边车拒绝空白或畸形的租户、主体、请求 ID 和权限，不依赖 Edge 先检查', async () => {
    const tenants = ['', ' ', '\t\n', '\u3000', '\ufeff', '\u200b', ' acme', 'acme ', 'acme,beta'];
    const rejected = [
      ...[...tenants, 'ａcme', 'a'.repeat(129)].map((tenantId) => ({ tenantId })),
      ...['', ' ', '\u200b', 'user ', 'a\u0000b'].map((subjectId) => ({ subjectId })),
      ...['', ' '].map((requestId) => ({ requestId })),
      ...['', ' ', 'runs:read runs:write'].map((scope) => ({ scopes: ['runs:read', scope] })),
    ];
    for (const context of rejected) {
      const { status, body } = await policyDecision({ tenantId: 'tenant-identity', ...context });
      const label = JSON.stringify(context);
      assert.equal(status, 403, label);
      assert.equal(body.decision, 'deny', label);
      assert.equal(body.code, 'identity_invalid', label);
    }
    for (const tenantId of [undefined, null, 7]) {
      assert.equal((await policyDecision({ tenantId })).status, 422, `租户 ${tenantId}`);
    }
    for (const tenantId of ['', 'Tenant-Identity', 'tenant-identity ', 'tenant%2Didentity']) {
      const { status, body } = await policyDecision(
        { tenantId: 'tenant-identity', subjectId: `user${tenantId.length}` },
        { tenantId },
      );
      assert.equal(status, 403, tenantId);
      assert.equal(body.code, 'tenant_mismatch', tenantId);
    }
    assert.equal((await policyDecision({ tenantId: 'tenant-identity-ok' })).status, 200);
  });

  await check('JWKS 里有用不上的公钥时，RS256 令牌仍然有效', async () => {
    const usable = mocks.state.jwks;
    mocks.state.jwks = { keys: [...unusableKeys(usable.keys[0]), ...usable.keys] };
    try {
      await withEdge({}, async (base) => {
        const response = await get(base, '/v1/edge-context', mocks.token({}, 'key-2'));
        assert.equal(response.status, 200);
        assert.equal(response.body.subject, 'user-demo');
        const encryption = await get(base, '/v1/edge-context', mocks.token({}, 'key-2', 'rsa-enc'));
        expectError(encryption, 401, 'unauthorized', false);
      });
    } finally {
      mocks.state.jwks = usable;
    }
  });

  await check('并发 200 个随机 kid 的无效令牌，对身份服务最多发 2 次请求', async () => {
    await withEdge({}, async (base) => {
      const calls = mocks.state.jwksRequests;
      const statuses = await Promise.all(
        Array.from({ length: 200 }, async () => {
          const kid = randomBytes(8).toString('hex');
          return (await get(base, '/v1/edge-context', mocks.token({}, 'key-2', kid))).status;
        }),
      );
      assert.deepEqual([...new Set(statuses)], [401]);
      const requested = mocks.state.jwksRequests - calls;
      assert.ok(requested <= 2, `发了 ${requested} 次`);
      assert.equal((await get(base, '/v1/edge-context', mocks.token({}, 'key-2'))).status, 200);
    });
  });

  await check('取不到 JWKS 时返回 503 而不是 401，凭据本身无效仍是 401', async () => {
    mocks.state.jwksAvailable = false;
    try {
      await withEdge({}, async (base) => {
        const calls = mocks.state.jwksRequests;
        for (let attempt = 0; attempt < 5; attempt++) {
          const response = await get(base, '/v1/edge-context', mocks.token({}, 'key-2'));
          expectError(response, 503, 'upstream_unavailable', true);
          assert.equal(response.headers.get('www-authenticate'), null);
          assert.ok(Number(response.headers.get('retry-after')) > 0);
        }
        assert.equal(mocks.state.jwksRequests - calls, 1, '失败后要隔一会儿再请求身份服务');
        expectError(await get(base, '/v1/edge-context', 'not-a-jwt'), 401, 'unauthorized', false);
        assert.equal((await get(base, '/v1/edge-context', apiKey)).status, 200);
      });
    } finally {
      mocks.state.jwksAvailable = true;
    }
  });

  await check('环境里设了代理变量时，策略、JWKS 和 BFF 请求都不经过代理', async () => {
    const proxied = [];
    const proxy = createServer((incoming, response) => {
      proxied.push(`${incoming.method} ${incoming.url}`);
      response.writeHead(502).end();
    }).on('connect', (incoming, socket) => {
      proxied.push(`CONNECT ${incoming.url}`);
      socket.destroy();
    });
    const listening = once(proxy, 'listening');
    proxy.listen(0, '127.0.0.1');
    await listening;
    const url = `http://127.0.0.1:${proxy.address().port}`;
    const environment = { NO_PROXY: '', no_proxy: '' };
    for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) {
      environment[name] = url;
      environment[name.toLowerCase()] = url;
    }
    try {
      await withEdge(environment, async (base) => {
        const token = mocks.token({ tenant_id: 'tenant-proxy' }, 'key-2');
        const response = await get(base, '/v1/workspaces', token);
        assert.deepEqual(proxied, []);
        assert.equal(response.status, 200);
      });
    } finally {
      proxy.close();
      proxy.closeAllConnections();
    }
  });

  await check('请求路径逐字匹配，规整后才相同的路径不能绕过鉴权', async () => {
    const calls = mocks.state.policyRequests.length;
    const targets = [
      '//',
      '//healthz',
      '/healthz/',
      '/%68ealthz',
      '/healthz/../v1/edge-context',
      '//v1/edge-context',
      '/v1/edge-context/',
      '/v1%2Fedge-context',
      '//v1/ws',
      '/v1/ws/',
      '/v1/runs/',
      '/v1//runs',
      '/v1/./runs',
      'http://edge/v1//runs',
    ];
    for (const target of targets) {
      assert.equal(await rawStatus(edge.address, target), 401, `${target}，不带凭据`);
      assert.equal(await rawStatus(edge.address, target, apiKey), 404, `${target}，带凭据`);
    }
    for (const id of ['..', '%2e%2e', '%2F', 'a%2Fcancel', 'a;b', 'a\\b']) {
      const target = `/v1/runs/${id}`;
      assert.equal(await rawStatus(edge.address, target), 401, `${target}，不带凭据`);
      assert.equal(await rawStatus(edge.address, target, apiKey), 400, `${target}，带凭据`);
    }
    await rawStatus(edge.address, '*', undefined, 'OPTIONS');
    await rawStatus(edge.address, 'edge:80', undefined, 'CONNECT');
    assert.equal(await rawStatus(edge.address, '/healthz'), 200);
    assert.equal(mocks.state.policyRequests.length, calls);
  });

  await check('连接数到上限后新连接被关闭，迟迟不发完请求头的连接会被断开', async () => {
    await withEdge({ MAX_CONNECTIONS: '3', HEADER_TIMEOUT_MS: '700' }, async (base) => {
      const { hostname, port } = new URL(base);
      const idle = Array.from({ length: 3 }, () => connect(Number(port), hostname));
      for (const socket of idle) socket.on('error', () => {}).write('GET /healthz HTTP/1.1\r\n');
      await Promise.all(idle.map((socket) => once(socket, 'connect')));
      const closed = Promise.all(idle.map((socket) => once(socket.resume(), 'close')));
      await delay(200);
      const refused = await rawStatus(base, '/healthz').catch(() => 0);
      assert.equal(refused, 0, '第 4 条连接应当被直接关闭');
      await Promise.race([
        closed,
        delay(5000).then(() => assert.fail('没发完请求头的连接 5 秒后还开着')),
      ]);
      assert.equal((await request(base, '/healthz')).status, 200);
    });
  });

  await check('收到 SIGTERM 后完成在途请求，立即断开长连接和空闲连接，退出码为 0', async () => {
    await withEdge({ POLICY_TIMEOUT_MS: '5000' }, async (base, instance) => {
      const { hostname, port } = new URL(base);
      const idle = connect(Number(port), hostname).on('error', () => {});
      const idleClosed = once(idle.resume(), 'close').then(() => performance.now());
      const token = mocks.token({ tenant_id: 'tenant-shutdown' }, 'key-2');
      assert.equal((await get(base, '/v1/edge-context', token)).status, 200);
      const webSocket = await openWebSocket(base, 'ticket-shutdown');
      const calls = mocks.state.policyRequests.length;
      mocks.state.policyDelayMs = 800;
      try {
        const pending = get(base, '/v1/workspaces', token).then((response) => ({
          status: response.status,
          at: performance.now(),
        }));
        pending.catch(() => {});
        while (mocks.state.policyRequests.length === calls) await delay(10);
        instance.terminate();
        while ((await rawStatus(base, '/healthz').catch(() => 0)) !== 0) await delay(10);
        const refusedAt = performance.now();
        const { status, at } = await pending;
        assert.equal(status, 200, '在途请求应当正常完成');
        assert.ok(refusedAt < at, '在途请求完成之前就应当停止接受新连接');
        assert.ok((await webSocket.closed) < at, '长连接应当立即断开，不等在途请求');
        assert.ok((await idleClosed) < at, '空闲连接应当立即断开，不等在途请求');
        assert.equal(await exitCode(instance), 0);
      } finally {
        mocks.state.policyDelayMs = 0;
      }
    });
  });

  await check('在途请求超过停机期限时断开，退出码仍为 0，边车停机同样以 0 退出', async () => {
    const environment = { SHUTDOWN_TIMEOUT_MS: '300', POLICY_TIMEOUT_MS: '10000' };
    await withEdge(environment, async (base, instance) => {
      const calls = mocks.state.policyRequests.length;
      mocks.state.policyStalled = true;
      try {
        const cut = assert.rejects(get(base, '/v1/workspaces', demoKey));
        while (mocks.state.policyRequests.length === calls) await delay(10);
        const stoppedAt = performance.now();
        instance.terminate();
        await cut;
        assert.equal(await exitCode(instance), 0);
        const elapsed = performance.now() - stoppedAt;
        assert.ok(elapsed >= 290 && elapsed < 5000, `用了 ${elapsed} 毫秒`);
      } finally {
        mocks.state.policyStalled = false;
      }
    });
    const other = await processes.start(sidecarBinary, sidecarEnv);
    other.terminate();
    assert.equal(await exitCode(other), 0);
  });

  await check('HOST 可以是主机名，非法配置在启动时指出变量并以 1 退出', async () => {
    for (const [binary, environment] of [
      [edgeBinary, { ...edgeEnv, HOST: 'localhost' }],
      [sidecarBinary, { ...sidecarEnv, POLICY_HOST: 'localhost' }],
    ]) {
      const instance = await processes.start(binary, environment);
      assert.equal((await request(instance.address, '/healthz')).status, 200);
      await instance.stop();
    }
    const port = new URL(edge.address).port;
    const edgeCases = [
      { HOST: 'no-such-host.invalid' },
      { PORT: port },
      { PORT: '+4070' },
      { API_KEYS: 'has space' },
      { G2_DEMO_KEY: '中文密钥' },
      { MAX_CONNECTIONS: '0' },
      { HEADER_TIMEOUT_MS: '18446744073709551615' },
      { SHUTDOWN_TIMEOUT_MS: 'soon' },
      { POLICY_URL: 'http://127.0.0.1:4071' },
      { POLICY_MAX_IN_FLIGHT: '-1' },
      { BFF_URL: 'ftp://127.0.0.1' },
      { BFF_INTERNAL_TOKEN: ' padded' },
      { OIDC_JWKS_URL: '' },
      { OIDC_JWKS_PROXY: 'proxy' },
    ];
    const sidecarCases = [
      { POLICY_HOST: 'no-such-host.invalid' },
      { POLICY_PORT: '70000' },
      { POLICY_RATE_LIMIT: '0' },
      { POLICY_SUBJECT_RATE_LIMIT: 'many' },
      { POLICY_RATE_WINDOW_SECONDS: '0' },
      { ALLOWED_ORIGINS: 'https://app.example.test/' },
    ];
    for (const [binary, base, cases] of [
      [edgeBinary, edgeEnv, edgeCases],
      [sidecarBinary, sidecarEnv, sidecarCases],
    ]) {
      for (const invalid of cases) {
        const [[name, value]] = Object.entries(invalid);
        const label = `${name}=${value}`;
        const failure = await processes.start(binary, { ...base, ...invalid }).then(
          async (instance) => {
            await instance.stop();
            assert.fail(`${label} 时不应当启动成功`);
          },
          (error) => error.message,
        );
        assert.match(failure, /提前退出：1\n/, label);
        assert.match(failure, /启动失败：/, label);
        assert.ok(failure.includes(name), `${label} 的说明里没有变量名：${failure}`);
        assert.doesNotMatch(failure, /panicked/, label);
      }
    }
  });

  await check('调用边车和 BFF 失败时写结构化日志，不带凭据、票据和请求体', async () => {
    const closed = createServer().listen(0, '127.0.0.1');
    await once(closed, 'listening');
    const { port } = closed.address();
    await new Promise((done) => closed.close(done));
    const unreachable = `http://127.0.0.1:${port}`;
    const call = (base, id, path, method = 'GET') =>
      request(base, path, {
        method,
        headers: { Authorization: `Bearer ${demoKey}`, 'x-request-id': id, traceparent },
        ...(method === 'POST' && { body: 'body-secret' }),
      });
    await withEdge({ BFF_URL: unreachable }, async (base, instance) => {
      const token = mocks.token({ tenant_id: 'tenant-log' }, 'key-2');
      const response = await request(base, '/v1/workspaces?name=query-secret', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, 'x-request-id': 'req-bff', traceparent },
      });
      expectError(response, 503, 'upstream_unavailable', true);
      const line = await failureLog(instance, 'req-bff');
      assert.equal(line.target, 'bff');
      assert.equal(line.error, 'connect');
      assert.equal(line.method, 'GET');
      assert.equal(line.path, '/v1/workspaces');
      assert.equal(line.trace_id, traceparent.split('-')[1]);

      const { hostname, port: edgePort } = new URL(base);
      const socket = connect(Number(edgePort), hostname);
      socket.write(
        'GET /v1/ws?ticket=ticket-secret HTTP/1.1\r\nHost: edge\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
          'X-Request-Id: req-ws\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
      );
      assert.match(String((await once(socket, 'data'))[0]), /^HTTP\/1\.1 503 /);
      socket.destroy();
      assert.equal((await failureLog(instance, 'req-ws')).path, '/v1/ws');
      for (const secret of [token, 'query-secret', 'ticket-secret', bffToken]) {
        assert.ok(!instance.output().includes(secret), '日志里不应当有凭据、票据或查询参数');
      }
    });
    await withEdge({ POLICY_URL: unreachable + policyPath }, async (base, instance) => {
      const response = await call(base, 'req-policy', '/v1/workspaces', 'POST');
      expectError(response, 503, 'upstream_unavailable', true);
      const line = await failureLog(instance, 'req-policy');
      assert.equal(line.target, 'policy');
      assert.equal(line.error, 'connect');
      assert.equal(line.path, policyPath);
      for (const secret of [demoKey, 'body-secret']) {
        assert.ok(!instance.output().includes(secret), '日志里不应当有凭据或请求体');
      }
    });
    mocks.state.policyStalled = true;
    try {
      await withEdge({}, async (base, instance) => {
        expectError(await call(base, 'req-timeout', '/v1/workspaces'), 504, 'timeout', true);
        const line = await failureLog(instance, 'req-timeout');
        assert.equal(line.error, 'timeout');
        assert.ok(line.durationMs >= 450, `耗时 ${line.durationMs}`);
      });
    } finally {
      mocks.state.policyStalled = false;
    }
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
      // 过期时间取自令牌的 exp，BFF 靠它在令牌过期后结束实时连接
      const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
      assert.equal(response.body.context.credentialExpiresAt, exp);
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

  await check('同租户里没有权限的用户用完自己的额度，不影响同事；租户总额度仍然有效', async () => {
    const as = (sub, scope = 'runs:read') =>
      mocks.token({ tenant_id: 'tenant-shared', sub, scope }, 'key-2');
    const denied = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      denied.push((await preview(as('intern', 'other:scope'))).status);
    }
    assert.ok(denied.includes(403) && denied.includes(429), denied.join('、'));
    assert.equal((await preview(as('colleague'))).status, 200);
    const others = [];
    for (const name of ['second', 'third', 'fourth', 'fifth']) {
      others.push((await preview(as(name))).status);
    }
    assert.ok(others.includes(429), '租户总额度应当仍然有效');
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
