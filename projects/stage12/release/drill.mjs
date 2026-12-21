import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createAgentClient } from '../bff/src/agent.ts';
import { createBffApp } from '../bff/src/app.ts';
import { createProcessFixture, policyPath } from '../edge-test-fixtures.mjs';
import { readFaultEvidence, readWorkbenchEvidence } from './evidence.mjs';
import { costExample, summarizeSample } from './metrics.mjs';

const host = '127.0.0.1';
const projects = resolve(import.meta.dirname, '../..');
const target = resolve(process.env.CARGO_TARGET_DIR || join(projects, 'stage12/target/edge-http'));
const sampleCount = 24;
const concurrency = 4;
const requestTimeoutMs = 2000;

function elapsedSince(started) {
  return Math.round((performance.now() - started) * 100) / 100;
}

async function runLocalDrill(directory, signal, report, check) {
  const processes = createProcessFixture(signal);
  const edgeKey = randomUUID();
  const bffToken = randomUUID();
  const agentKey = randomUUID();
  const origin = 'http://127.0.0.1:5178';
  const noProxy = { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
  const previousConfig = join(directory, 'edge-previous.json');
  const activeConfig = join(directory, 'edge-active.json');
  let bff;
  let edge;
  let edgePort = '0';
  let edgeBinary;

  async function applyConfig(config) {
    await writeFile(activeConfig + '.next', JSON.stringify(config));
    await rename(activeConfig + '.next', activeConfig);
    await edge?.stop();
    const active = JSON.parse(await readFile(activeConfig, 'utf8'));
    edge = await processes.start(edgeBinary, {
      ...noProxy,
      HOST: host,
      PORT: edgePort,
      API_KEYS: '',
      G2_DEMO_KEY: edgeKey,
      OIDC_JWKS_URL: '',
      OIDC_ISSUER: '',
      OIDC_AUDIENCE: '',
      BFF_URL: `http://${host}:${bff.server.address().port}`,
      BFF_INTERNAL_TOKEN: bffToken,
      POLICY_TIMEOUT_MS: '500',
      POLICY_MAX_IN_FLIGHT: '32',
      POLICY_URL: active.POLICY_URL,
    });
    edgePort = new URL(edge.address).port;
  }

  async function request(route, { method = 'GET', query, body } = {}) {
    const requestId = randomUUID();
    const url = new URL(route, edge.address);
    if (query) url.search = new URLSearchParams(query).toString();
    const observation = { method, route, requestId, status: null };
    const started = performance.now();
    try {
      const response = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${edgeKey}`,
          'x-request-id': requestId,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
      });
      observation.status = response.status;
      // 计时到收到完整 JSON 契约应答。
      const value = await response.json();
      return {
        ...observation,
        elapsedMs: elapsedSince(started),
        requestIdMatches: response.headers.get('x-request-id') === requestId,
        value,
      };
    } catch (error) {
      return {
        ...observation,
        elapsedMs: elapsedSince(started),
        failure: error.name === 'TimeoutError' ? 'timeout' : 'invalid-or-unavailable-response',
      };
    }
  }

  let workspaceId;
  let baselineSession;
  const listSessions = () => request('/v1/sessions', { query: { workspaceId } });

  function containsSession(response, session) {
    return (
      response.status === 200 &&
      response.requestIdMatches &&
      Array.isArray(response.value?.sessions) &&
      response.value.sessions.some(
        (item) =>
          item?.id === session.id &&
          item.workspaceId === workspaceId &&
          item.title === session.title,
      )
    );
  }

  async function createSession(title) {
    const response = await request('/v1/sessions', {
      method: 'POST',
      body: { workspaceId, title },
    });
    assert.equal(response.status, 201, '创建会话须返回 201');
    assert.ok(response.requestIdMatches, '创建会话须能关联原请求');
    const session = response.value?.session;
    assert.ok(session && typeof session.id === 'string' && session.id, '缺少会话编号');
    assert.equal(session.title, title);
    assert.equal(session.workspaceId, workspaceId);
    return { session, observation: retainObservation(response) };
  }

  async function collectSample() {
    const observations = new Array(sampleCount);
    const started = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async (_, worker) => {
        for (let index = worker; index < sampleCount; index += concurrency) {
          const response = await listSessions();
          const passed = containsSession(response, baselineSession);
          observations[index] = {
            ...retainObservation(response),
            result: passed ? 'passed' : 'failed',
            ...(passed ? {} : { reason: response.failure ?? 'contract-mismatch' }),
          };
        }
      }),
    );
    report.sample = summarizeSample(observations, {
      elapsedMs: elapsedSince(started),
      concurrency,
    });
    report.sample.requestTimeoutMs = requestTimeoutMs;
    assert.equal(report.sample.failures, 0, '本次并发采样含不合格业务响应');
  }

  try {
    const started = await check('baseline', async () => {
      edgeBinary = await processes.build(
        join(projects, 'edge-gateway/rust'),
        'edge-gateway-rust',
        target,
      );
      const sidecarBinary = await processes.build(
        join(projects, 'edge-policy-rust'),
        'policy-sidecar',
        target,
      );
      const sidecar = await processes.start(sidecarBinary, {
        ...noProxy,
        POLICY_HOST: host,
        POLICY_PORT: '0',
        ALLOWED_ORIGINS: origin,
        POLICY_RATE_LIMIT: '1000',
        POLICY_WEBHOOK_SECRET: randomUUID(),
      });
      // 会话读写使用 BFF 自己的 SQLite，无需启动运行与实时服务。
      const unusedUpstream = 'http://127.0.0.1:1';
      bff = createBffApp({
        databasePath: join(directory, 'bff.sqlite'),
        internalToken: bffToken,
        agent: createAgentClient({
          agentUrl: unusedUpstream,
          realtimeUrl: unusedUpstream,
          apiKey: agentKey,
        }),
        realtimeUrl: unusedUpstream,
        apiKey: agentKey,
        allowedOrigins: [origin],
      });
      const listening = once(bff.server, 'listening');
      bff.server.listen(0, host);
      await listening;

      const config = { revision: 'baseline', POLICY_URL: sidecar.address + policyPath };
      await writeFile(previousConfig, JSON.stringify(config));
      await applyConfig(config);
      const workspaces = await request('/v1/workspaces');
      assert.equal(workspaces.status, 200, '公开入口须能读取工作区');
      workspaceId = workspaces.value?.workspaces?.[0]?.id;
      assert.ok(workspaceId, '缺少演练工作区编号');
      const { session, observation } = await createSession('发布前核对会话');
      baselineSession = session;
      const list = await listSessions();
      report.rollback.baseline = {
        createdSession: observation,
        listedSession: retainObservation(list),
      };
      assert.ok(containsSession(list, session), '发布前应可读回新建的会话');
    });
    if (!started) return;

    await check('capacitySample', collectSample);
    await check('candidate', async () => {
      await applyConfig({ revision: 'candidate', POLICY_URL: '' });
      const health = await request('/healthz');
      const business = await listSessions();
      report.rollback.candidate = {
        removedSetting: 'POLICY_URL',
        health: retainObservation(health),
        business: retainObservation(business),
        errorCode: business.value?.error?.code ?? null,
      };
      assert.equal(health.status, 200, '候选配置应能启动进程');
      assert.equal(health.value?.status, 'ok');
      assert.equal(business.status, 503, '候选配置应破坏合格业务请求');
      assert.equal(business.value?.error?.code, 'upstream_unavailable');
      assert.ok(business.requestIdMatches, '故障须能关联原请求');
    });
    await check('restore', async () => {
      const started = performance.now();
      const previous = JSON.parse(await readFile(previousConfig, 'utf8'));
      await applyConfig(previous);
      const health = await request('/healthz');
      const original = await listSessions();
      const originalSessionVisible = containsSession(original, baselineSession);
      report.rollback.restored = {
        revision: previous.revision,
        health: retainObservation(health),
        originalSession: retainObservation(original),
        originalSessionVisible,
      };
      assert.equal(health.status, 200, '回滚后健康检查须返回 200');
      assert.equal(health.value?.status, 'ok');
      assert.ok(originalSessionVisible, '恢复后须能读到原会话');
      const { session, observation } = await createSession('回滚后核对会话');
      const list = await listSessions();
      const newSessionVisible = containsSession(list, session);
      Object.assign(report.rollback.restored, {
        createdSession: observation,
        listedSession: retainObservation(list),
        newSessionVisible,
        restoreElapsedMs: elapsedSince(started),
      });
      assert.ok(newSessionVisible && containsSession(list, baselineSession), '恢复后须能读写会话');
    });
  } finally {
    try {
      await processes.close();
    } finally {
      if (bff?.server.listening) await bff.close();
    }
  }
}

function retainObservation({ method, route, requestId, status, elapsedMs }) {
  return { method, route, requestId, status, elapsedMs };
}

const controller = new AbortController();
const stop = () => controller.abort(new Error('演练已中断'));
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const reportPath = process.env.STAGE12_REPORT_PATH
  ? resolve(process.env.STAGE12_REPORT_PATH)
  : join(await mkdtemp(join(tmpdir(), 'stage12-release-report-')), 'release-report.json');
const directory = await mkdtemp(join(tmpdir(), 'stage12-release-'));
const report = {
  schemaVersion: 1,
  startedAt: new Date().toISOString(),
  scope: 'isolated-local-release-drill',
  checks: [],
  sample: null,
  rollback: { service: 'Rust Edge', mechanism: 'restart-with-previous-config' },
  cost: costExample(),
};

async function check(name, action) {
  try {
    await action();
    report.checks.push({ name, status: 'passed' });
    return true;
  } catch (error) {
    recordFailure(name, error);
    return false;
  }
}

function recordFailure(name, error) {
  console.error(`${name} 失败`, error.message);
  report.checks.push({ name, status: 'failed' });
}

try {
  await runLocalDrill(directory, controller.signal, report, check).catch((error) =>
    recordFailure('localDrill', error),
  );
  report.faultEvidence = await readFaultEvidence(process.env);
  report.workbenchEvidence = await readWorkbenchEvidence(process.env.WORKBENCH_EVIDENCE_PATH);
  const evidence = [...report.faultEvidence, report.workbenchEvidence];
  const evidenceStatuses = evidence.map(({ status }) => status);
  report.evidenceCoverage = evidenceStatuses.every((status) => status === 'passed')
    ? 'complete'
    : 'partial';
  const requireEvidence = process.env.STAGE12_REQUIRE_EVIDENCE === '1';
  if (requireEvidence && report.evidenceCoverage !== 'complete') {
    console.error('缺少通过的联调或故障证据，详见演练报告');
  }
  const failed =
    report.checks.some(({ status }) => status === 'failed') ||
    evidenceStatuses.some((status) => status !== 'passed' && status !== 'not-run') ||
    (requireEvidence && report.evidenceCoverage !== 'complete') ||
    controller.signal.aborted;
  report.result = failed ? 'failed' : 'passed';
  report.finishedAt = new Date().toISOString();
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`演练报告 ${reportPath}`);
  console.log(`演练 ${report.result}，引用证据 ${report.evidenceCoverage}`);
  process.exitCode = failed ? 1 : 0;
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  await rm(directory, { recursive: true, force: true });
}
