import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { responseMedia, validateJson } from '../../packages/contracts/test/openapi-support.mjs';

const taskSchemaPath = '/v1/tasks/{runId}';
const taskScope = 'runs:read runs:write approvals:write';
const taskPlan = {
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
};

function expectStatus({ status, body }, expected) {
  assert.equal(status, expected, JSON.stringify(body));
  return body;
}

function expectResponse(response, path, method, status) {
  const body = expectStatus(response, status);
  assert.equal(validateJson(responseMedia(path, method, status), body), null);
  return body;
}

function agentEvents(dbPath, runId) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare('SELECT type, data FROM events WHERE run_id = ? ORDER BY seq')
      .all(runId)
      .map(({ type, data }) => ({ type, data: JSON.parse(data) }));
  } finally {
    db.close();
  }
}

function assertJobHistory(job, events) {
  assert.ok(events.length > 0);
  for (const [index, event] of events.entries()) {
    assert.equal(event.seq, index + 1);
    assert.equal(event.runId, job.runId);
    assert.equal(event.traceId, job.traceId);
    if (event.executionId !== null) {
      assert.equal(event.jobId, job.jobId);
      assert.ok(job.executions.some(({ executionId }) => executionId === event.executionId));
    }
  }
  assert.equal(events.at(-1).status, job.status);
}

export async function taskMatrix({
  check,
  request,
  waitFor,
  workspaceIdFor,
  createSession,
  stack,
  signal,
  recordEvidence,
}) {
  async function accountForTasks(tenantId = 'task-workbench') {
    const claims = { sub: randomUUID(), tenant_id: tenantId };
    const token = stack.token({ ...claims, scope: taskScope });
    return { claims, token, workspaceId: await workspaceIdFor(token) };
  }

  function post(path, body, token, headers) {
    return request(path, { method: 'POST', body, token, headers });
  }

  function createTask(account, scenario, key = randomUUID(), headers = {}) {
    return post(
      '/tasks',
      { ...taskPlan, workspaceId: account.workspaceId, scenario },
      account.token,
      {
        ...headers,
        'idempotency-key': key,
      },
    );
  }

  function action(account, task, name, body, headers) {
    return post(`/tasks/${task.runId}/${name}`, body, account.token, headers);
  }

  async function waitStatus(account, task, status) {
    let actual = task.status;
    return waitFor(
      `任务 ${task.runId} 进入 ${status}`,
      async () => {
        const { task: current } = expectStatus(
          await request(`/tasks/${task.runId}`, { token: account.token }),
          200,
        );
        actual = current.status;
        return current.status === status && current;
      },
      () => `，当前状态为 ${actual}`,
      15_000,
    );
  }

  async function eventsFor(account, task, after = 0) {
    return expectResponse(
      await request(`/tasks/${task.runId}/events?after=${after}`, { token: account.token }),
      taskSchemaPath + '/events',
      'get',
      200,
    ).events;
  }

  async function awaitingApproval(account, scenario) {
    const { task } = expectResponse(await createTask(account, scenario), '/v1/tasks', 'post', 201);
    return waitStatus(account, task, 'waiting_approval');
  }

  async function decide(account, task, decision) {
    return expectResponse(
      await action(account, task, 'decision', { decision }),
      taskSchemaPath + '/decision',
      'post',
      200,
    ).task;
  }

  async function inspectJob({ claims, workspaceId }, { runId }) {
    const { address, token } = stack.taskRunner;
    const context = Buffer.from(
      JSON.stringify({
        requestId: randomUUID(),
        tenantId: claims.tenant_id,
        subjectId: claims.sub,
        scopes: ['runs:read'],
      }),
    ).toString('base64url');
    const response = await fetch(`${address}/v1/jobs/${runId}?workspaceId=${workspaceId}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      headers: { 'x-task-token': token, 'x-edge-context': context },
    });
    const body = await response.json();
    if (response.status === 404) return null;
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.job;
  }

  await check(
    '任务审批关联真实 Agent 授权，客户端离开后 Go 只创建一张工单，Trace 回放可续读',
    async () => {
      const account = await accountForTasks();
      const key = randomUUID();
      const traceId = randomBytes(16).toString('hex');
      const headers = { traceparent: `00-${traceId}-0123456789abcdef-01` };
      const responses = await Promise.all([
        createTask(account, 'normal', key, headers),
        createTask(account, 'normal', key, headers),
      ]);
      assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
      const [first, replay] = responses.map((response) =>
        expectResponse(response, '/v1/tasks', 'post', response.status),
      );
      assert.equal(first.task.runId, replay.task.runId);
      assert.equal(first.task.traceId, traceId);
      expectStatus(await createTask(account, 'slow', key, headers), 409);

      const waiting = await waitStatus(account, first.task, 'waiting_approval');
      assert.equal(waiting.jobId, null);
      assert.equal(waiting.ticketId, null);
      assert.deepEqual(waiting.executions, []);
      assert.equal(await inspectJob(account, waiting), null);
      const before = await eventsFor(account, waiting);
      assertJobHistory(waiting, before);
      assert.ok(before.some(({ status }) => status === 'planning'));
      const approval = agentEvents(stack.agentDbPath, waiting.runId).find(
        ({ type }) => type === 'tool.approval_required',
      );
      assert.equal(approval?.data.name, 'request_ticket');
      assert.deepEqual(approval.data.arguments, { ...taskPlan, scenario: 'normal' });

      await stack.restartBff();
      const approver = {
        ...account,
        token: stack.token({ ...account.claims, scope: 'runs:read approvals:write' }),
      };
      await decide(approver, waiting, 'approve');
      const job = await waitFor('Go 在后台完成工单', async () => {
        const current = await inspectJob(account, waiting);
        return current?.status === 'succeeded' && current;
      });
      await waitStatus(account, waiting, 'succeeded');
      const done = expectResponse(
        await request(`/tasks/${waiting.runId}`, { token: account.token }),
        taskSchemaPath,
        'get',
        200,
      ).task;
      assert.equal(done.status, 'succeeded');
      assert.equal(done.jobId, job.jobId);
      assert.equal(done.traceId, job.traceId);
      assert.equal(done.requestId, waiting.requestId);
      assert.equal(job.ticketId, 'WO-1001');
      assert.equal(done.ticketId, job.ticketId);
      assert.deepEqual(done.executions, job.executions);
      assert.equal(done.executions.length, 1);
      assert.deepEqual(
        done.executions[0].attempts.map(({ status }) => status),
        ['succeeded'],
      );
      assert.equal((await decide(approver, done, 'approve')).jobId, done.jobId);
      expectStatus(await action(approver, done, 'decision', { decision: 'reject' }), 409);

      const authorized = agentEvents(stack.agentDbPath, done.runId).find(
        ({ type }) => type === 'tool.completed',
      );
      assert.equal(authorized?.data.call_id, approval.data.call_id);
      assert.deepEqual(authorized.data.result, { approved: true });
      const persisted = JSON.parse(await readFile(stack.taskRunner.dbPath, 'utf8'));
      const records = persisted.records.filter(({ job }) => job.runId === done.runId);
      assert.equal(records.length, 1);
      assert.deepEqual(
        {
          id: records[0].ticket?.ticketId,
          title: records[0].ticket?.title,
          description: records[0].ticket?.description,
        },
        { id: done.ticketId, ...taskPlan },
      );

      const full = await eventsFor(account, done);
      assertJobHistory(done, full);
      assert.deepEqual(full.slice(0, before.length), before);
      assert.deepEqual(
        await eventsFor(account, done, before.at(-1).seq),
        full.slice(before.length),
      );
      assert.deepEqual(await eventsFor(account, done, full.at(-1).seq), []);
      const offset = full.length - job.events.length;
      assert.deepEqual(
        full.slice(offset),
        job.events.map((event) => ({ ...event, seq: event.seq + offset })),
      );
    },
  );

  for (const { operation, status } of [
    { operation: 'decision', status: 'rejected' },
    { operation: 'cancel', status: 'cancelled' },
  ]) {
    await check(
      `任务审批前${operation === 'decision' ? '拒绝' : '取消'}后没有派发 Go 作业`,
      async () => {
        const account = await accountForTasks();
        const waiting = await awaitingApproval(account, 'normal');
        const body = operation === 'decision' ? { decision: 'reject' } : {};
        expectResponse(
          await action(account, waiting, operation, body),
          taskSchemaPath + '/' + operation,
          'post',
          200,
        );
        const done = await waitStatus(account, waiting, status);
        assert.equal(done.jobId, null);
        assert.equal(done.ticketId, null);
        assert.deepEqual(done.executions, []);
        assert.equal(await inspectJob(account, done), null);
        assertJobHistory(done, await eventsFor(account, done));
        const events = agentEvents(stack.agentDbPath, done.runId);
        assert.equal(
          events.some(({ type }) => type === 'tool.completed'),
          false,
        );
        if (operation === 'decision') {
          assert.ok(
            events.some(
              ({ type, data }) => type === 'tool.approval_resolved' && data.decision === 'reject',
            ),
          );
        } else {
          assert.equal(events.at(-1)?.type, 'run.cancelled');
        }
      },
    );
  }

  await check('取消 Go 正在运行的任务，保留取消尝试且无工单', async () => {
    const account = await accountForTasks();
    const waiting = await awaitingApproval(account, 'slow');
    await decide(account, waiting, 'approve');
    const running = await waitStatus(account, waiting, 'running');
    assert.ok(running.jobId);
    assert.equal(running.ticketId, null);
    expectResponse(
      await action(account, running, 'cancel', {}),
      taskSchemaPath + '/cancel',
      'post',
      200,
    );
    const cancelled = await waitStatus(account, running, 'cancelled');
    assert.equal(cancelled.ticketId, null);
    assert.equal(cancelled.executions[0].executionId, running.executions[0].executionId);
    assert.deepEqual(
      cancelled.executions[0].attempts.map(({ status }) => status),
      ['cancelled'],
    );
    assert.equal((await inspectJob(account, cancelled)).ticketId, null);
    assertJobHistory(cancelled, await eventsFor(account, cancelled));
  });

  await check('Go 首次超时后自动重试，同一执行序列保留两次尝试', async () => {
    const account = await accountForTasks();
    const waiting = await awaitingApproval(account, 'timeout_once');
    await decide(account, waiting, 'approve');
    const done = await waitStatus(account, waiting, 'succeeded');
    assert.match(done.ticketId, /^WO-\d+$/);
    assert.equal(done.executions.length, 1);
    const [{ attempts, executionId }] = done.executions;
    assert.deepEqual(
      attempts.map(({ attempt, status }) => [attempt, status]),
      [
        [1, 'timed_out'],
        [2, 'succeeded'],
      ],
    );
    for (const { startedAt, finishedAt, message } of attempts) {
      assert.ok(message);
      assert.ok(Date.parse(finishedAt) >= Date.parse(startedAt));
    }
    const events = await eventsFor(account, done);
    assertJobHistory(done, events);
    assert.ok(
      events.some(
        (event) =>
          event.status === 'retry_wait' && event.executionId === executionId && event.attempt === 1,
      ),
    );
  });

  await check('Go 三次失败进入死信，手动重试可去重并保留旧执行及历史', async () => {
    const account = await accountForTasks();
    const waiting = await awaitingApproval(account, 'always_fail');
    const approval = agentEvents(stack.agentDbPath, waiting.runId).find(
      ({ type }) => type === 'tool.approval_required',
    );
    assert.equal(approval?.data.name, 'request_ticket');
    assert.deepEqual(approval.data.arguments, { ...taskPlan, scenario: 'always_fail' });
    await decide(account, waiting, 'approve');
    const failed = await waitStatus(account, waiting, 'dead_letter');
    assert.ok(failed.jobId);
    assert.equal(failed.ticketId, null);
    assert.equal(failed.executions.length, 1);
    const [original] = failed.executions;
    assert.deepEqual(
      original.attempts.map(({ attempt, status }) => [attempt, status]),
      [
        [1, 'failed'],
        [2, 'failed'],
        [3, 'failed'],
      ],
    );
    const previous = await eventsFor(account, failed);
    assertJobHistory(failed, previous);
    const body = { executionId: original.executionId };
    const headers = { 'idempotency-key': randomUUID() };
    const responses = await Promise.all([
      action(account, failed, 'retry', body, headers),
      action(account, failed, 'retry', body, headers),
    ]);
    const [first, replay] = responses.map(
      (response) => expectResponse(response, taskSchemaPath + '/retry', 'post', 200).task,
    );
    assert.equal(first.executions.length, 2);
    assert.equal(first.executions[1].executionId, replay.executions[1].executionId);
    assert.notEqual(first.executions[1].executionId, original.executionId);
    expectStatus(
      await action(account, failed, 'retry', { executionId: randomUUID() }, headers),
      409,
    );
    expectStatus(
      await action(account, failed, 'retry', body, { 'idempotency-key': randomUUID() }),
      409,
    );

    const done = await waitStatus(account, failed, 'succeeded');
    assert.equal(done.jobId, failed.jobId);
    assert.equal(done.traceId, failed.traceId);
    assert.match(done.ticketId, /^WO-\d+$/);
    const authorized = agentEvents(stack.agentDbPath, done.runId).find(
      ({ type }) => type === 'tool.completed',
    );
    assert.equal(authorized?.data.call_id, approval.data.call_id);
    assert.deepEqual(authorized.data.result, { approved: true });
    assert.deepEqual(done.executions[0], original);
    assert.deepEqual(
      done.executions[1].attempts.map(({ attempt, status }) => [attempt, status]),
      [[1, 'succeeded']],
    );
    const events = await eventsFor(account, done);
    assertJobHistory(done, events);
    assert.deepEqual(events.slice(0, previous.length), previous);
    const replayedEvents = await eventsFor(account, done, previous.at(-1).seq);
    assert.deepEqual(replayedEvents, events.slice(previous.length));
    recordEvidence?.('task', {
      workspaceId: account.workspaceId,
      runId: done.runId,
      jobId: done.jobId,
      traceId: done.traceId,
      requestId: done.requestId,
      ticketId: done.ticketId,
      status: done.status,
      approval: { callId: approval.data.call_id, approved: authorized.data.result.approved },
      executions: done.executions.map(({ executionId, status, attempts }) => ({
        executionId,
        status,
        attempts: attempts.map(({ attempt, status }) => ({ attempt, status })),
      })),
      events: events.map(({ seq, status, executionId, attempt }) => ({
        seq,
        status,
        executionId,
        attempt,
      })),
      replayAfter: previous.at(-1).seq,
      replayCount: replayedEvents.length,
    });
  });

  await check('一个工作区占满自己的队列时，另一租户的任务照常完成', async () => {
    const [heavy, other] = [await accountForTasks(), await accountForTasks('task-neighbour')];
    const queueLimit = 8;
    const waiting = [];
    for (let index = 0; index <= queueLimit; index += 1) {
      waiting.push(await awaitingApproval(heavy, 'slow'));
    }
    try {
      for (const task of waiting) await decide(heavy, task, 'approve');
      const jobs = () => Promise.all(waiting.map((task) => inspectJob(heavy, task)));
      await waitFor('前 8 项任务进入 Go 队列', async () => {
        const accepted = (await jobs()).filter(Boolean);
        return accepted.length === queueLimit;
      });

      const small = await awaitingApproval(other, 'normal');
      await decide(other, small, 'approve');
      // 要等一个慢任务让出 worker。直接问 Go，长时间轮询不占 Edge 的限流额度。
      await waitFor(
        '另一租户的任务完成',
        async () => (await inspectJob(other, small))?.status === 'succeeded',
        undefined,
        30_000,
      );
      const done = await waitStatus(other, small, 'succeeded');
      assert.match(done.ticketId, /^WO-\d+$/);
      const held = await jobs();
      assert.equal(held.filter(Boolean).length, queueLimit);
      const pending = waiting[held.findIndex((job) => !job)];
      const { task } = expectStatus(
        await request(`/tasks/${pending.runId}`, { token: heavy.token }),
        200,
      );
      assert.equal(task.status, 'planning');
      assert.equal(task.message, '当前工作区待处理任务已达上限，等待派发');
      assert.equal(task.jobId, null);
    } finally {
      for (const task of waiting) await action(heavy, task, 'cancel', {});
    }
    // 等待期间先执行的慢任务可能已经完成，其余都应取消，不留给后面的用例。
    await waitFor('占满队列的任务全部结束', async () =>
      (await Promise.all(waiting.map((task) => inspectJob(heavy, task)))).every(
        (job) => !job || job.status === 'cancelled' || job.status === 'succeeded',
      ),
    );
  });

  await check('任务列表、详情及写操作校验权限、工作区、租户和主体', async () => {
    const account = await accountForTasks();
    const waiting = await awaitingApproval(account, 'normal');
    const { claims, workspaceId } = account;
    const readOnly = stack.token({ ...claims, scope: 'runs:read' });
    const writeOnly = stack.token({ ...claims, scope: 'runs:write' });
    const list = `/tasks?workspaceId=${workspaceId}`;
    const path = `/tasks/${waiting.runId}`;
    const reader = expectResponse(
      await request(list, { token: readOnly }),
      '/v1/tasks',
      'get',
      200,
    );
    assert.equal(reader.canWrite, false);
    assert.equal(reader.canApprove, false);
    assert.equal(reader.tasks.length, 1);
    assert.equal(reader.tasks[0].runId, waiting.runId);
    expectResponse(await request(path, { token: readOnly }), taskSchemaPath, 'get', 200);
    await eventsFor({ token: readOnly }, waiting);
    expectStatus(await createTask({ ...account, token: readOnly }, 'normal'), 403);
    expectStatus(await post(path + '/decision', { decision: 'approve' }, readOnly), 403);
    expectStatus(await post(path + '/cancel', {}, readOnly), 403);
    expectStatus(
      await post(path + '/retry', { executionId: randomUUID() }, readOnly, {
        'idempotency-key': randomUUID(),
      }),
      403,
    );
    expectStatus(await request(list, { token: writeOnly }), 403);

    for (const foreign of [
      { ...claims, sub: randomUUID() },
      { ...claims, tenant_id: randomUUID() },
    ]) {
      const token = stack.token({ ...foreign, scope: taskScope });
      expectStatus(await request(list, { token }), 404);
      expectStatus(await request(path, { token }), 404);
      expectStatus(await request(path + '/events?after=0', { token }), 404);
      expectStatus(await post(path + '/decision', { decision: 'approve' }, token), 404);
      expectStatus(await post(path + '/cancel', {}, token), 404);
      expectStatus(
        await post(path + '/retry', { executionId: randomUUID() }, token, {
          'idempotency-key': randomUUID(),
        }),
        404,
      );
      expectStatus(await createTask({ workspaceId, token }, 'normal'), 404);
      const own = await workspaceIdFor(token);
      const { tasks } = expectStatus(await request(`/tasks?workspaceId=${own}`, { token }), 200);
      assert.deepEqual(tasks, []);
    }

    const session = await createSession(account.token);
    const encoded = Buffer.from(JSON.stringify({ ...taskPlan, scenario: 'normal' })).toString(
      'base64url',
    );
    expectStatus(
      await post(
        '/runs',
        { sessionId: session.id, input: `[[scenario:task-ticket]] ${encoded}` },
        account.token,
        {
          'idempotency-key': randomUUID(),
        },
      ),
      400,
    );
    assert.equal((await waitStatus(account, waiting, 'waiting_approval')).jobId, null);
    assert.equal(await inspectJob(account, waiting), null);
    await decide(account, waiting, 'reject');
  });
}
