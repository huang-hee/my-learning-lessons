import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readFaultEvidence, readWorkbenchEvidence } from './evidence.mjs';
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

test('标准 JUnit 按唯一用例名读取，重复回执必须有通过的独立证据', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'stage12-release-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'workbench.xml');
  const name = '企&#x4E1A;回调校验原始字节、时间戳和原包重放，按事件去重且保留唯一消费审计';
  const passed = `<testcase name="${name}"/>`;
  const xml = (testcases) => `<?xml version="1.0"?><testsuites><testsuite>
    <testcase name="创建工作区会话并对并发请求去重，拒绝同键异参"></testcase>
    ${testcases}
  </testsuite></testsuites>`;
  const cases = [
    ['通过', xml(passed), 'passed'],
    ['缺少用例', xml(''), 'missing'],
    ['跳过', xml(`<testcase name="${name}"><skipped/></testcase>`), 'skipped'],
    [
      '断言失败',
      xml(`<testcase name="${name}"><failure>断言未满足</failure></testcase>`),
      'failed',
    ],
    ['执行错误', xml(`<testcase name="${name}"><error>异常终止</error></testcase>`), 'failed'],
    ['重名', xml(passed + passed), 'missing'],
    ['截断', xml(passed).replace('</testsuite></testsuites>', ''), 'invalid'],
    ['多个根元素', xml(passed) + '<testsuite/>', 'invalid'],
    ['错误根元素', `<report><testsuite>${passed}</testsuite></report>`, 'invalid'],
    ['注释中的用例', xml(`<!--${passed}-->`), 'missing'],
    ['日志中的用例', xml(`<system-out><![CDATA[${passed}]]></system-out>`), 'missing'],
  ];
  for (const [label, report, expected] of cases) {
    await context.test(label, async () => {
      await writeFile(path, report);
      const results = await readFaultEvidence({ WORKBENCH_JUNIT_PATH: path });
      assert.equal(
        results.find(({ scenario }) => scenario === 'duplicateWebhook').status,
        expected,
      );
      const duplicate = results.find(({ scenario }) => scenario === 'duplicate');
      assert.equal(duplicate.status, expected === 'invalid' ? 'invalid' : 'passed');
    });
  }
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
