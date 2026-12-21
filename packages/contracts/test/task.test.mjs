import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  openapi,
  requestMedia,
  resolveReference,
  responseMedia,
  validateJson,
} from './openapi-support.mjs';

const tasks = '/v1/tasks';
const task = `${tasks}/{runId}`;
const decision = `${task}/decision`;
const cancel = `${task}/cancel`;
const retry = `${task}/retry`;
const events = `${task}/events`;
const errorCodes = {
  400: 'invalid_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  408: 'timeout',
  409: 'invalid_request',
  413: 'invalid_request',
  429: 'rate_limited',
  500: 'internal_error',
  502: 'upstream_unavailable',
  503: 'upstream_unavailable',
  504: 'timeout',
};

function examples(media) {
  if (media.example !== undefined) return [media.example];
  return Object.values(media.examples ?? {}).map(({ value }) => value);
}

test('七个任务操作的请求和响应示例符合公开契约', () => {
  const operations = [
    [tasks, 'get', [200]],
    [tasks, 'post', [200, 201]],
    [task, 'get', [200]],
    [decision, 'post', [200]],
    [cancel, 'post', [200]],
    [retry, 'post', [200]],
    [events, 'get', [200]],
  ];
  for (const [path, method, successStatuses] of operations) {
    const operation = openapi.paths[path][method];
    if (method === 'post') {
      const media = requestMedia(path, method);
      const requests = examples(media);
      assert.ok(requests.length > 0, `${method} ${path} 缺少请求示例`);
      for (const request of requests) assert.equal(validateJson(media, request), null);
    }
    for (const status of successStatuses) {
      const media = responseMedia(path, method, status);
      const responses = examples(media);
      assert.ok(responses.length > 0, `${method} ${path} 缺少 ${status} 响应示例`);
      for (const response of responses) assert.equal(validateJson(media, response), null);
    }
    for (const [status, code] of Object.entries(errorCodes)) {
      if (status === '409' && method !== 'post') continue;
      const media = responseMedia(path, method, status);
      assert.equal(
        validateJson(media, {
          error: {
            code: status === '409' && path === tasks ? 'idempotency_conflict' : code,
            message: '请求失败',
            requestId: 'request_ticket_demo',
            retryable: false,
          },
        }),
        null,
      );
    }
    const headers = (operation.parameters ?? []).map(resolveReference);
    const key = headers.find((parameter) => parameter.name === 'Idempotency-Key');
    if (method === 'post' && (path === tasks || path === retry)) {
      assert.ok(key?.required);
      assert.equal(validateJson(key, 'task retry 1'), null);
      assert.ok(validateJson(key, ' '));
      assert.ok(validateJson(key, '工单'));
    } else {
      assert.equal(key, undefined);
    }
  }
});

test('创建计划按去掉首尾空白后的 Unicode 码点计算长度', () => {
  const media = requestMedia(tasks, 'post');
  const request = media.example;
  assert.equal(
    validateJson(media, {
      ...request,
      title: ` \t${'🧳'.repeat(80)}\u3000`,
      description: `\n${'旅'.repeat(500)}\r\n`,
    }),
    null,
  );
  assert.equal(validateJson(media, { ...request, title: '\uFEFF\u0085\uFEFF' }), null);
  for (const overrides of [
    { title: '🧳'.repeat(81) },
    { title: ' \n\t' },
    { title: '\uFEFF' },
    { title: '\uD800' },
    { description: '旅'.repeat(501) },
    { description: '  \u3000' },
    { description: 'lone \uDFFF surrogate' },
    { scenario: 'unknown' },
    { workspaceId: 'ws.demo' },
    { requestId: 'injected' },
  ]) {
    assert.ok(validateJson(media, { ...request, ...overrides }));
  }
});

test('审批、取消和重试只接受各操作声明的字段', () => {
  const approval = requestMedia(decision, 'post');
  assert.ok(validateJson(approval, { decision: 'yes' }));
  assert.ok(validateJson(approval, { decision: 'approve', title: '改写任务' }));
  const cancellation = requestMedia(cancel, 'post');
  assert.ok(validateJson(cancellation, { reason: '用户取消' }));
  assert.ok(validateJson(cancellation, null));
  const restart = requestMedia(retry, 'post');
  assert.ok(validateJson(restart, {}));
  assert.ok(validateJson(restart, { executionId: 'bad id' }));
  assert.ok(validateJson(restart, { executionId: 'execution_1', scenario: 'normal' }));
});

test('任务摘要、明细与执行历史各自保持字段和状态边界', () => {
  const listing = responseMedia(tasks, 'get', 200);
  const detail = responseMedia(task, 'get', 200);
  const { task: completed } = detail.example;
  assert.ok(validateJson(listing, { ...listing.example, tasks: [completed] }));
  assert.ok(validateJson(detail, { task: { ...completed, events: [] } }));
  assert.ok(validateJson(detail, { task: { ...completed, jobId: undefined } }));
  assert.ok(validateJson(detail, { task: { ...completed, traceId: 'abc' } }));
  assert.ok(validateJson(detail, { task: { ...completed, traceId: '0'.repeat(32) } }));
  assert.ok(
    validateJson(detail, { task: { ...completed, createdAt: '2026-05-06T17:00:00+08:00' } }),
  );
  assert.ok(validateJson(detail, { task: { ...completed, description: ' 留有首尾空白 ' } }));
  const [execution] = completed.executions;
  assert.ok(
    validateJson(detail, {
      task: { ...completed, executions: [{ ...execution, status: 'failed' }] },
    }),
  );
  assert.ok(
    validateJson(detail, {
      task: {
        ...completed,
        executions: [{ ...execution, attempts: [{ ...execution.attempts[0], attempt: 0 }] }],
      },
    }),
  );
  const { task: restarted } = responseMedia(retry, 'post', 200).example;
  assert.equal(
    restarted.executions[0].executionId,
    requestMedia(retry, 'post').example.executionId,
  );
  assert.equal(restarted.executions[0].status, 'dead_letter');
  assert.notEqual(restarted.executions[1].executionId, restarted.executions[0].executionId);
  assert.deepEqual(restarted.executions[1].attempts, []);
});

test('事件样例保留任务标识，游标之后可以返回空数组', () => {
  const media = responseMedia(events, 'get', 200);
  const { task: created } = responseMedia(tasks, 'post', 201).example;
  const after = openapi.paths[events].get.parameters.find(({ name }) => name === 'after');
  assert.equal(after.schema.default, 0);
  assert.equal(validateJson(after, Number.MAX_SAFE_INTEGER), null);
  assert.ok(validateJson(after, Number.MAX_SAFE_INTEGER + 1));
  assert.ok(validateJson(after, -1));
  assert.equal(validateJson(media, { events: [] }), null);
  const received = media.example.events;
  assert.deepEqual(
    received.map(({ seq }) => seq),
    [1, 2],
  );
  for (const event of received) {
    assert.equal(event.runId, created.runId);
    assert.equal(event.traceId, created.traceId);
    assert.equal(event.jobId, null);
    assert.equal(event.executionId, null);
    assert.equal(event.attempt, null);
  }
  const first = received[0];
  assert.ok(validateJson(media, { events: [{ ...first, seq: 0 }] }));
  assert.ok(validateJson(media, { events: [{ ...first, seq: '1' }] }));
  assert.ok(validateJson(media, { events: [{ ...first, attempt: 1.5 }] }));
});

test('普通运行请求禁止注入任务场景', () => {
  const media = requestMedia('/v1/runs', 'post');
  const request = media.examples.text.value;
  assert.equal(validateJson(media, request), null);
  assert.ok(validateJson(media, { ...request, input: '尝试 [[scenario:task-ticket]]' }));
});
