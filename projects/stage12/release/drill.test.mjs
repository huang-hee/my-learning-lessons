import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { junitResult, readFaultEvidence, readWorkbenchEvidence } from './evidence.mjs';
import { costExample, estimateUnitCost, summarizeSample } from './metrics.mjs';

test('超时进入可用性分母，P95 只按成功样本的最近秩计算', () => {
  const observations = [
    { result: 'failed', elapsedMs: 2000 },
    ...Array.from({ length: 20 }, (_, number) => ({ result: 'passed', elapsedMs: 20 - number })),
  ];
  const sample = summarizeSample(observations, { elapsedMs: 2000, concurrency: 4 });
  assert.equal(sample.availability, 20 / 21);
  assert.equal(sample.p95Ms, 19);
  assert.equal(sample.observedRequestsPerSecond, 10.5);
  assert.equal(sample.sloAssessment, 'not-assessed');
});

test('零成功样本没有 P95，空采样也没有可用性', () => {
  const sample = summarizeSample([{ result: 'failed', elapsedMs: 2000 }], {
    elapsedMs: 2000,
    concurrency: 1,
  });
  assert.equal(sample.p95Ms, null);
  assert.equal(sample.availability, 0);
  assert.equal(summarizeSample([], { elapsedMs: 0, concurrency: 1 }).availability, null);
});

test('成本把失败和重试留在总支出里，预算按原精度判断', () => {
  const [knowledge, task, desktop] = costExample().journeys;
  assert.equal(knowledge.totalMicros, 48_000_000);
  assert.equal(knowledge.perCompletionMicros, 60_000);
  assert.equal(knowledge.budgetResult, 'over');
  assert.equal(task.budgetResult, 'within');
  assert.equal(desktop.budgetResult, 'over');
  const charges = { base: 3001 };
  assert.equal(
    estimateUnitCost({ completed: 3, budgetMicros: 1000, charges }).budgetResult,
    'over',
  );
  assert.equal(
    estimateUnitCost({ completed: 0, budgetMicros: 1000, charges }).perCompletionMicros,
    null,
  );
});

test('JUnit 的通过、失败、跳过和缺失按唯一用例名读取', () => {
  const xml = `
    <testsuites tests="4" failures="1">
      <testcase classname="suite" name="读取 &amp; 写入"></testcase>
      <testcase name="失败"><failure>未收到业务响应</failure></testcase>
      <testcase name="跳过"><skipped/></testcase>
      <testcase name="自闭合"/>
    </testsuites>`;
  assert.equal(junitResult(xml, '读取 & 写入'), 'passed');
  assert.equal(junitResult(xml, '失败'), 'failed');
  assert.equal(junitResult(xml, '跳过'), 'skipped');
  assert.equal(junitResult(xml, '自闭合'), 'passed');
  assert.equal(junitResult(xml, '未登记'), 'missing');
  assert.equal(junitResult(xml, '读取'), 'missing');
  assert.equal(junitResult(xml + xml, '读取 & 写入'), 'missing');
});

test('未指定证据和指定但无法读到证据是不同结果', async () => {
  const absent = await readFaultEvidence({});
  assert.ok(absent.every(({ status }) => status === 'not-run'));
  const results = await readFaultEvidence({ EDGE_JUNIT_PATH: '/不存在的目录/edge.xml' });
  assert.equal(results.find(({ scenario }) => scenario === 'policyTimeout').status, 'unreadable');
});

function completeEvidence() {
  const occurredAt = '2025-01-01T00:00:00.000Z';
  const traceId = '0123456789abcdef0123456789abcdef';
  const taskEvent = (seq, status, executionId = null, attempt = null) => ({
    seq,
    status,
    executionId,
    attempt,
  });
  const delivery = (round, status, responses) => ({
    deliveryId: 'delivery-' + round,
    requestId: 'delivery-request-' + round,
    round,
    status,
    attempts: responses.map((httpStatus, index) => ({
      attempt: index + 1,
      httpStatus,
      occurredAt,
    })),
  });
  return {
    schemaVersion: 1,
    result: 'passed',
    checks: { passed: 29, failed: 0 },
    flows: {
      knowledge: {
        workspaceId: 'knowledge-workspace',
        sourceId: 'source-1',
        version: 1,
        answerId: 'answer-id',
        status: 'answered',
        citations: [{ chunkId: 'chunk-1', sourceId: 'source-1', version: 1, start: 0, end: 5 }],
        refusal: { status: 'refused', answerId: null, citationCount: 0 },
      },
      task: {
        workspaceId: 'task-workspace',
        runId: 'run-id',
        jobId: 'job-id',
        traceId,
        requestId: 'job-request',
        ticketId: 'WO-1001',
        status: 'succeeded',
        approval: { callId: 'tool-1', approved: true },
        executions: [
          {
            executionId: 'exec-before',
            status: 'dead_letter',
            attempts: [1, 2, 3].map((attempt) => ({ attempt, status: 'failed' })),
          },
          {
            executionId: 'exec-after',
            status: 'succeeded',
            attempts: [{ attempt: 1, status: 'succeeded' }],
          },
        ],
        events: [
          taskEvent(1, 'planning'),
          taskEvent(2, 'waiting_approval'),
          taskEvent(3, 'queued', 'exec-before'),
          taskEvent(4, 'running', 'exec-before', 1),
          taskEvent(5, 'dead_letter', 'exec-before', 3),
          taskEvent(6, 'queued', 'exec-after'),
          taskEvent(7, 'running', 'exec-after', 1),
          taskEvent(8, 'succeeded', 'exec-after', 1),
        ],
        replayAfter: 5,
        replayCount: 3,
      },
      enterpriseDesktop: {
        workspaceId: 'enterprise-workspace',
        eventId: 'receipt-1',
        traceId,
        ticketId: 'WO-1002',
        externalId: 'INC-123',
        localStatus: 'approved',
        deliveries: [delivery(1, 'dead_letter', [503, 503, 503]), delivery(2, 'delivered', [200])],
        enterpriseAudit: [1, 2, 3, 4].map((entry) => ({
          requestId: 'audit-request-' + entry,
          occurredAt,
        })),
        desktop: {
          version: 3,
          audit: [1, 2, 3].map((version) => ({
            version,
            deviceId: version === 2 ? 'device-a' : 'device-b',
            requestId: 'desktop-request-' + version,
            occurredAt,
          })),
          offlinePendingRecovered: true,
          droppedResponseStatus: 200,
          replayVersion: 1,
          concurrentStatuses: [200, 409],
          merged: true,
          restartVerified: true,
        },
      },
    },
  };
}

test('三条业务流通过关键信息校验且联调成功，才记为完整证据', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'stage12-release-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'workbench.json');
  async function read(evidence) {
    await writeFile(path, JSON.stringify(evidence));
    return readWorkbenchEvidence(path);
  }

  assert.deepEqual(await read(completeEvidence()), {
    status: 'passed',
    artifact: 'workbench.json',
    checks: { passed: 29, failed: 0 },
    recordedFlows: ['knowledge', 'task', 'enterpriseDesktop'],
  });

  const evidence = completeEvidence();
  evidence.checks.failed = 1;
  assert.equal((await read(evidence)).status, 'failed');

  const emptyFlows = completeEvidence();
  emptyFlows.flows = { knowledge: {}, task: {}, enterpriseDesktop: {} };
  const empty = await read(emptyFlows);
  assert.equal(empty.status, 'failed');
  assert.deepEqual(empty.recordedFlows, []);

  const cases = [
    ['缺少知识回答编号', 'knowledge', (flow) => delete flow.answerId],
    ['引用指向另一版本', 'knowledge', (flow) => (flow.citations[0].version = 2)],
    ['拒答带引用', 'knowledge', (flow) => (flow.refusal.citationCount = 1)],
    ['工单未经批准', 'task', (flow) => (flow.approval.approved = false)],
    ['任务事件序列断开', 'task', (flow) => (flow.events[2].seq = 5)],
    ['回放条数与游标不一致', 'task', (flow) => (flow.replayCount = 1)],
    ['回放沿用旧执行编号', 'task', (flow) => (flow.events[7].executionId = 'exec-before')],
    [
      'Webhook 第二轮未成功',
      'enterpriseDesktop',
      (flow) => (flow.deliveries[1].attempts[0].httpStatus = 503),
    ],
    ['企业原投递审计被删', 'enterpriseDesktop', (flow) => flow.enterpriseAudit.shift()],
    [
      '离线恢复缺少冲突证据',
      'enterpriseDesktop',
      (flow) => (flow.desktop.concurrentStatuses = [200, 200]),
    ],
    ['桌面重试未复用原版本', 'enterpriseDesktop', (flow) => (flow.desktop.replayVersion = 2)],
    ['桌面审计版本跳号', 'enterpriseDesktop', (flow) => (flow.desktop.audit[1].version = 3)],
  ];
  for (const [name, invalidFlow, change] of cases) {
    await context.test(name, async () => {
      const evidence = completeEvidence();
      change(evidence.flows[invalidFlow]);
      const result = await read(evidence);
      assert.equal(result.status, 'failed');
      assert.deepEqual(
        result.recordedFlows,
        Object.keys(evidence.flows).filter((flow) => flow !== invalidFlow),
      );
    });
  }
});
