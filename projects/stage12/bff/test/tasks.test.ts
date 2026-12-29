import type {
  Stage12EventEnvelope,
  Stage12RequestContext,
  Stage12Task,
  Stage12TaskEvent,
  Stage12TaskJobStatus,
  Stage12TaskPlan,
} from '@mll/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentError, type AgentClient, type AgentRun } from '../src/agent.ts';
import { createBffApp } from '../src/app.ts';
import { BffError } from '../src/errors.ts';
import type { RunnerApi, RunnerJob } from '../src/task-runner.ts';
import { createTaskLog } from '../src/task-log.ts';
import { createRunnerApi } from '../src/task-runner.ts';
import { MAX_UNFINISHED_TASKS, TaskStore, type TaskRecord } from '../src/task-store.ts';

const identity: Stage12RequestContext = {
  requestId: 'request-first',
  tenantId: 'tenant-1',
  subjectId: 'subject-1',
  scopes: ['runs:read', 'runs:write', 'approvals:write'],
  traceparent: '00-11111111111111111111111111111111-2222222222222222-01',
};
const token = 'unit-test-internal-token';
const at = '2026-02-01T00:00:00.000Z';
const submitted = {
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
  scenario: 'normal',
} as const;
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function fixture() {
  const run: AgentRun = {
    id: 'run-ticket',
    upstreamSessionId: 'upstream-session',
    status: 'queued',
    lastSeq: 0,
    createdAt: at,
  };
  const upstreamEvents: Stage12EventEnvelope[] = [];
  let plan: Stage12TaskPlan = submitted;
  let job: RunnerJob | undefined;
  let createKey: string | undefined;
  let confirmed = false;
  const approvals = {
    failNextCreate: false,
    failNextDecision: false,
    failNextDispatch: false,
    rejectDispatchCancellation: false,
    deferAuthorization: false,
    invalidPlan: false,
    failNextRetry: false,
    rejectDispatch: null as BffError | null,
    rejectRetry: null as BffError | null,
  };
  function agentEvent(eventType: string, data: unknown) {
    run.lastSeq++;
    upstreamEvents.push({
      version: 1,
      seq: run.lastSeq,
      eventId: `agent:${run.lastSeq}`,
      eventType,
      occurredAt: at,
      requestId: identity.requestId,
      tenantId: identity.tenantId,
      runId: run.id,
      data,
    });
  }
  function confirm() {
    if (confirmed) return;
    confirmed = true;
    agentEvent('tool.completed', { call_id: 'call-ticket', result: { approved: true } });
    run.status = 'completed';
    agentEvent('run.completed', {});
  }
  const agent = {
    createRun: vi.fn<AgentClient['createRun']>(({ input, idempotencyKey }) => {
      const created = createKey === undefined;
      if (created) {
        createKey = idempotencyKey;
        expect(input.startsWith('[[scenario:task-ticket]] ')).toBe(true);
        plan = JSON.parse(
          Buffer.from(input.split(' ')[1] ?? '', 'base64url').toString(),
        ) as Stage12TaskPlan;
        run.status = 'waiting_approval';
        agentEvent('tool.approval_required', {
          call_id: 'call-ticket',
          name: 'request_ticket',
          arguments: approvals.invalidPlan ? { ...plan, title: '其他工单' } : plan,
        });
      } else {
        expect(idempotencyKey).toBe(createKey);
      }
      if (approvals.failNextCreate) {
        approvals.failNextCreate = false;
        throw new AgentError(504, 'timeout', 'Agent 响应丢失', true);
      }
      return Promise.resolve({ ...run, created });
    }),
    getRun() {
      return Promise.resolve({ ...run });
    },
    cancelRun: vi.fn<AgentClient['cancelRun']>(() => {
      run.status = 'cancelled';
      agentEvent('run.cancelled', {});
      return Promise.resolve({ ...run });
    }),
    decideApproval: vi.fn<AgentClient['decideApproval']>((runId, callId, decision) => {
      expect(runId).toBe(run.id);
      expect(callId).toBe('call-ticket');
      agentEvent('tool.approval_resolved', { call_id: callId, decision, arguments: plan });
      run.status = 'running';
      if (decision === 'approve' && !approvals.deferAuthorization) confirm();
      if (approvals.failNextDecision) {
        approvals.failNextDecision = false;
        throw new AgentError(504, 'timeout', '审批响应丢失', true);
      }
      return Promise.resolve({ ...run });
    }),
    readEvents(_, after) {
      return Promise.resolve(upstreamEvents.filter((event) => event.seq > after));
    },
  } satisfies AgentClient;
  function activeJob() {
    if (!job) throw new Error('还未派工');
    return job;
  }
  function setJobStatus(status: Stage12TaskJobStatus) {
    const current = activeJob();
    const last = current.executions.at(-1);
    if (!last) throw new Error('缺少执行记录');
    current.status = status;
    last.status = status;
    if (status === 'succeeded') current.ticketId = 'ticket-local';
    current.events.push({
      seq: current.events.length + 1,
      occurredAt: at,
      status,
      message: `Go Job ${status}`,
      runId: current.runId,
      jobId: current.jobId,
      executionId: last.executionId,
      attempt: null,
      traceId: current.traceId,
    });
  }
  const retryKeys = new Map<string, string>();
  const runner = {
    create: vi.fn<RunnerApi['create']>((ref, selected) => {
      expect(selected).toMatchObject(plan);
      expect(ref.context.subjectId).toBe(identity.subjectId);
      expect(ref.context.scopes).toEqual(['runs:read', 'runs:write']);
      if (approvals.rejectDispatch) throw approvals.rejectDispatch;
      if (!job) {
        job = {
          workspaceId: ref.workspaceId,
          runId: ref.runId,
          traceId: ref.traceId,
          jobId: 'job-1',
          status: 'queued',
          createdAt: at,
          updatedAt: at,
          executions: [
            { executionId: 'execution-1', status: 'queued', createdAt: at, attempts: [] },
          ],
          ticketId: null,
          message: 'Go Job 已排队',
          events: [],
        };
        setJobStatus('queued');
      }
      if (approvals.failNextDispatch) {
        approvals.failNextDispatch = false;
        throw new BffError(504, 'timeout', 'Go 创建响应丢失', true);
      }
      return Promise.resolve(structuredClone(activeJob()));
    }),
    get: vi.fn<RunnerApi['get']>(() => Promise.resolve(structuredClone(activeJob()))),
    cancel: vi.fn<RunnerApi['cancel']>(() => {
      setJobStatus('cancelled');
      return Promise.resolve(structuredClone(activeJob()));
    }),
    cancelDispatch: vi.fn<RunnerApi['cancelDispatch']>(() => {
      if (approvals.rejectDispatchCancellation)
        throw new BffError(503, 'upstream_unavailable', 'Go 暂时不可用', true);
      if (!job) return Promise.resolve(null);
      if (job.status === 'succeeded') throw new BffError(409, 'invalid_request', '工单已创建');
      setJobStatus('cancelled');
      return Promise.resolve(structuredClone(activeJob()));
    }),
    retry: vi.fn<RunnerApi['retry']>((_, executionId, key) => {
      expect(executionId).toBe('execution-1');
      if (approvals.rejectRetry) throw approvals.rejectRetry;
      if (!retryKeys.has(key)) {
        retryKeys.set(key, executionId);
        activeJob().executions.push({
          executionId: 'execution-2',
          status: 'queued',
          createdAt: at,
          attempts: [],
        });
        setJobStatus('queued');
      }
      if (approvals.failNextRetry) {
        approvals.failNextRetry = false;
        throw new BffError(504, 'timeout', '重新执行响应丢失', true);
      }
      return Promise.resolve(structuredClone(activeJob()));
    }),
  } satisfies RunnerApi;
  return { agent, runner, confirm, approvals, setJobStatus };
}

async function start(fakes: ReturnType<typeof fixture>, databasePath = ':memory:') {
  const app = createBffApp({
    databasePath,
    internalToken: token,
    agent: fakes.agent,
    runner: fakes.runner,
    apiKey: token,
    realtimeUrl: 'http://127.0.0.1:1',
    allowedOrigins: [],
  });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('BFF 测试服务未绑定端口');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app.close();
  };
  cleanups.push(close);
  const prefix = `http://127.0.0.1:${address.port}/v1`;
  function request(
    path: string,
    body?: unknown,
    context = identity,
    key?: string,
  ): Promise<Response> {
    return fetch(prefix + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
        'x-edge-token': token,
        ...(key === undefined ? {} : { 'idempotency-key': key }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const workspaceResponse = (await (await request('/workspaces')).json()) as {
    workspaces: [{ id: string }];
  };
  const workspaceId = workspaceResponse.workspaces[0].id;
  const taskUrl = '/tasks/run-ticket';
  async function current(context = identity): Promise<Stage12Task> {
    const response = await request(taskUrl, undefined, context);
    expect(response.status).toBe(200);
    return ((await response.json()) as { task: Stage12Task }).task;
  }
  async function create(key = 'create-1', context = identity) {
    return request('/tasks', { ...submitted, workspaceId }, context, key);
  }
  return { close, create, request, workspaceId, taskUrl, current };
}

async function waitStatus(app: Awaited<ReturnType<typeof start>>, status: Stage12Task['status']) {
  await vi.waitFor(async () => expect((await app.current()).status).toBe(status));
}

it('校验范围、隔离任务和工作区，并在授权确认后自动派发', async () => {
  const fakes = fixture();
  fakes.approvals.deferAuthorization = true;
  const app = await start(fakes);
  const [first, replay] = await Promise.all([app.create(), app.create()]);
  expect([first.status, replay.status].sort()).toEqual([200, 201]);
  expect(fakes.agent.createRun).toHaveBeenCalledTimes(1);
  await waitStatus(app, 'waiting_approval');
  expect(await app.current()).toMatchObject({
    runId: 'run-ticket',
    traceId: '11111111111111111111111111111111',
    jobId: null,
    requestId: identity.requestId,
  });
  const other = { ...identity, subjectId: 'another' };
  expect((await app.request(app.taskUrl, undefined, other)).status).toBe(404);
  expect(
    (await app.request(`/tasks?workspaceId=${app.workspaceId}`, undefined, other)).status,
  ).toBe(404);
  expect(
    (
      await app.request(
        '/tasks',
        { ...submitted, workspaceId: app.workspaceId, title: '异参' },
        identity,
        'create-1',
      )
    ).status,
  ).toBe(409);
  const reader = { ...identity, scopes: ['runs:read'] };
  const list = await app.request(`/tasks?workspaceId=${app.workspaceId}`, undefined, reader);
  expect(await list.json()).toMatchObject({
    canWrite: false,
    canApprove: false,
    tasks: [{ runId: 'run-ticket' }],
  });
  expect((await app.create('readonly', reader)).status).toBe(403);
  expect(
    (await app.request(`${app.taskUrl}/decision`, { decision: 'approve' }, reader)).status,
  ).toBe(403);
  const approver = { ...identity, scopes: ['runs:read', 'approvals:write'] };
  expect(
    (await app.request(`${app.taskUrl}/decision`, { decision: 'approve' }, approver)).status,
  ).toBe(200);
  expect(fakes.runner.create).not.toHaveBeenCalled();
  fakes.confirm();
  // 不查询任务页，后台自己完成交接。
  await vi.waitFor(() => expect(fakes.runner.create).toHaveBeenCalledTimes(1));
  expect(
    (await app.request(`${app.taskUrl}/decision`, { decision: 'approve' }, approver)).status,
  ).toBe(200);
  expect(
    (await app.request(`${app.taskUrl}/decision`, { decision: 'reject' }, approver)).status,
  ).toBe(409);
  expect(await app.current()).toMatchObject({ status: 'queued', jobId: 'job-1', ticketId: null });
  fakes.setJobStatus('succeeded');
  await waitStatus(app, 'succeeded');
  expect((await app.current()).ticketId).toBe('ticket-local');
  const events = (
    (await (await app.request(`${app.taskUrl}/events`)).json()) as {
      events: Stage12TaskEvent[];
    }
  ).events;
  expect(events.map((event) => [event.seq, event.status])).toEqual([
    [1, 'planning'],
    [2, 'waiting_approval'],
    [3, 'planning'],
    [4, 'queued'],
    [5, 'succeeded'],
  ]);
  expect(new Set(events.map((event) => event.traceId))).toEqual(
    new Set(['11111111111111111111111111111111']),
  );
  expect(await (await app.request(`${app.taskUrl}/events?after=3`)).json()).toEqual({
    events: events.slice(3),
  });
  expect((await app.request(`${app.taskUrl}/events?after=1&after=2`)).status).toBe(400);
});

it('跨 BFF 重启重放丢失的创建、审批与派发响应，复用同一 Agent 运行和 Go 任务', async () => {
  const databaseDir = await mkdtemp(join(tmpdir(), 'stage12-task-test-'));
  cleanups.push(() => rm(databaseDir, { recursive: true, force: true }));
  const databasePath = join(databaseDir, 'stage12-bff.db');
  const fakes = fixture();
  fakes.approvals.failNextCreate = true;
  const initial = await start(fakes, databasePath);
  expect((await initial.create()).status).toBe(504);
  await initial.close();
  const restored = await start(fakes, databasePath);
  await waitStatus(restored, 'waiting_approval');
  const replay = await restored.create('create-1', { ...identity, requestId: 'retry-request' });
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({
    task: { runId: 'run-ticket', requestId: identity.requestId },
  });
  fakes.approvals.failNextDecision = true;
  fakes.approvals.failNextDispatch = true;
  expect(
    (await restored.request(`${restored.taskUrl}/decision`, { decision: 'approve' })).status,
  ).toBe(504);
  await restored.close();
  const resumed = await start(fakes, databasePath);
  await vi.waitFor(() => expect(fakes.runner.create).toHaveBeenCalledTimes(2), {
    timeout: 4000,
  });
  await waitStatus(resumed, 'queued');
  expect(await resumed.current()).toMatchObject({
    runId: 'run-ticket',
    jobId: 'job-1',
    traceId: '11111111111111111111111111111111',
  });
  expect(fakes.agent.createRun).toHaveBeenCalledTimes(2);
  expect(fakes.agent.decideApproval).toHaveBeenCalledTimes(1);
});

it.each([
  { found: true, status: 'queued', jobId: 'job-1' },
  { found: false, status: 'failed', jobId: null },
] as const)(
  '派发响应丢失超过 7 天后只查询不再创建，Go 有记录 = $found',
  async ({ found, status, jobId }) => {
    const databaseDir = await mkdtemp(join(tmpdir(), 'stage12-task-test-'));
    cleanups.push(() => rm(databaseDir, { recursive: true, force: true }));
    const databasePath = join(databaseDir, 'stage12-bff.db');
    const fakes = fixture();
    const app = await start(fakes, databasePath);
    expect((await app.create()).status).toBe(201);
    await waitStatus(app, 'waiting_approval');
    fakes.approvals.failNextDispatch = true;
    await app.request(`${app.taskUrl}/decision`, { decision: 'approve' });
    await app.close();
    expect(fakes.runner.create).toHaveBeenCalledTimes(1);

    const db = new DatabaseSync(databasePath);
    db.prepare(
      `UPDATE task_requests SET state = json_set(state, '$.dispatchedAt', ?, '$.nextCheckAt', 0)`,
    ).run(Date.now() - 7 * 24 * 60 * 60 * 1000);
    db.close();
    if (!found) {
      fakes.runner.get.mockRejectedValue(new BffError(404, 'not_found', '任务不存在'));
    }
    const resumed = await start(fakes, databasePath);
    await waitStatus(resumed, status);
    expect((await resumed.current()).jobId).toBe(jobId);
    expect(fakes.runner.create).toHaveBeenCalledTimes(1);
  },
);

it('已拒绝、参数不匹配和审批前取消均不会派发', async () => {
  for (const outcome of ['rejected', 'failed', 'cancelled'] as const) {
    const fakes = fixture();
    fakes.approvals.invalidPlan = outcome === 'failed';
    const app = await start(fakes);
    expect((await app.create()).status).toBe(201);
    if (outcome === 'rejected') {
      await waitStatus(app, 'waiting_approval');
      expect((await app.request(`${app.taskUrl}/decision`, { decision: 'reject' })).status).toBe(
        200,
      );
    }
    if (outcome === 'cancelled') {
      expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(200);
      expect(fakes.agent.cancelRun).toHaveBeenCalledTimes(1);
    }
    await waitStatus(app, outcome);
    expect(fakes.runner.create).not.toHaveBeenCalled();
    expect((await app.current()).jobId).toBeNull();
  }
});

it('只重试当前死信执行，丢响应后沿用原键，保留旧执行并可取消新执行', async () => {
  const fakes = fixture();
  const app = await start(fakes);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  const retry = (executionId: string, key: string) =>
    app.request(`${app.taskUrl}/retry`, { executionId }, identity, key);
  expect((await retry('execution-1', 'retry-1')).status).toBe(409);
  fakes.setJobStatus('dead_letter');
  await waitStatus(app, 'dead_letter');
  expect((await retry('wrong-execution', 'retry-1')).status).toBe(409);
  fakes.approvals.failNextRetry = true;
  expect((await retry('execution-1', 'retry-1')).status).toBe(504);
  expect((await retry('execution-1', 'retry-1')).status).toBe(200);
  expect((await retry('execution-1', 'retry-1')).status).toBe(200);
  expect((await retry('wrong-execution', 'retry-1')).status).toBe(409);
  expect(fakes.runner.retry).toHaveBeenCalledTimes(2);
  expect(await app.current()).toMatchObject({
    executions: [
      { executionId: 'execution-1', status: 'dead_letter' },
      { executionId: 'execution-2', status: 'queued' },
    ],
  });
  expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(200);
  expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(200);
  expect(fakes.runner.cancel).toHaveBeenCalledTimes(1);
  expect((await app.current()).status).toBe('cancelled');
});

it('Go HTTP 客户端转发可信上下文，保留重试拒绝和取消结果', async () => {
  const server = createServer((request, response) => {
    void reply().catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });

    async function reply() {
      expect(request.headers['x-task-token']).toBe(token);
      expect(
        JSON.parse(Buffer.from(String(request.headers['x-edge-context']), 'base64url').toString()),
      ).toMatchObject({ ...identity, runId: 'run-ticket' });
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
      if (request.url === '/v1/jobs') {
        expect(request.headers['idempotency-key']).toBeUndefined();
        expect(body).toMatchObject({
          workspaceId: 'ws',
          runId: 'run-ticket',
          title: submitted.title,
        });
        response.writeHead(503).end();
        return;
      }
      if (request.url === '/v1/jobs/run-ticket/cancel-dispatch') {
        expect(body).toEqual({ workspaceId: 'ws' });
        response.writeHead(204).end();
        return;
      }
      expect(request.url).toBe('/v1/jobs/run-ticket/retry');
      expect(request.headers['idempotency-key']).toMatch(/^[a-f0-9]{64}$/);
      expect(body).toEqual({
        executionId: 'execution-1',
        workspaceId: 'ws',
      });
      response.writeHead(429, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          error: { code: 'rate_limited', message: '历史容量已满', retryable: false },
        }),
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Go 测试服务未绑定端口');
  const runner = createRunnerApi({ url: `http://127.0.0.1:${address.port}`, internalToken: token });
  const ref = {
    context: identity,
    workspaceId: 'ws',
    runId: 'run-ticket',
    traceId: '1'.repeat(32),
  };
  await expect(
    runner.retry(ref, 'execution-1', `${'a'.repeat(127)} ${'b'.repeat(127)}`),
  ).rejects.toMatchObject({
    status: 429,
    code: 'rate_limited',
    retryable: false,
  });
  await expect(runner.cancelDispatch(ref)).resolves.toBeNull();
  await expect(runner.create(ref, submitted)).rejects.toMatchObject({ status: 503 });
});

it('临时队列满时退避，审批已经确认，可在 Go 接单之前取消', async () => {
  const fakes = fixture();
  fakes.approvals.rejectDispatch = new BffError(
    429,
    'rate_limited',
    '当前租户待处理任务已达上限',
    true,
  );
  const app = await start(fakes);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  const approved = await app.request(`${app.taskUrl}/decision`, { decision: 'approve' });
  expect(approved.status).toBe(200);
  expect(await approved.json()).toMatchObject({
    task: { status: 'planning', message: '当前租户待处理任务已达上限，等待派发', jobId: null },
  });
  const attempts = fakes.runner.create.mock.calls.length;
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  expect(fakes.runner.create).toHaveBeenCalledTimes(attempts);
  expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(200);
  expect((await app.current()).status).toBe('cancelled');
  expect(fakes.runner.cancel).not.toHaveBeenCalled();
});

it.each([false, true])('派发结果未知时恢复取消，Go 已接单=%s', async (created) => {
  const fakes = fixture();
  const unavailable = new BffError(503, 'upstream_unavailable', 'Go 暂时不可用', true);
  if (created) fakes.approvals.failNextDispatch = true;
  else fakes.approvals.rejectDispatch = unavailable;
  fakes.approvals.rejectDispatchCancellation = true;

  const temp = await mkdtemp(join(tmpdir(), 'stage12-cancel-dispatch-'));
  cleanups.push(() => rm(temp, { recursive: true, force: true }));
  const path = join(temp, 'bff.sqlite');
  const app = await start(fakes, path);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  expect(await app.current()).toMatchObject({ status: 'planning', jobId: null });

  fakes.approvals.rejectDispatch = unavailable;
  expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(503);
  await app.close();
  expect(fakes.runner.create).toHaveBeenCalledTimes(1);

  fakes.approvals.rejectDispatch = null;
  fakes.approvals.rejectDispatchCancellation = false;
  const reopened = await start(fakes, path);
  await waitStatus(reopened, 'cancelled');
  expect(await reopened.current()).toMatchObject({
    jobId: created ? 'job-1' : null,
    ticketId: null,
    executions: created ? [{ executionId: 'execution-1', status: 'cancelled' }] : [],
  });
  expect((await reopened.request(`${reopened.taskUrl}/cancel`, {})).status).toBe(200);
  expect(fakes.runner.create).toHaveBeenCalledTimes(1);
  expect(fakes.runner.cancel).not.toHaveBeenCalled();
  expect(fakes.runner.cancelDispatch).toHaveBeenCalledTimes(2);
});

it('派发一直失败时按间隔记日志，恢复后各记一行，都带着追踪 ID', async () => {
  const written = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  cleanups.push(() => Promise.resolve(written.mockRestore()));
  const fakes = fixture();
  fakes.approvals.rejectDispatch = new BffError(503, 'upstream_unavailable', 'Go 暂时不可用', true);
  const app = await start(fakes);
  await app.create();
  await waitStatus(app, 'waiting_approval');
  await app.request(`${app.taskUrl}/decision`, { decision: 'approve' });
  await vi.waitFor(() => expect(fakes.runner.create.mock.calls.length).toBeGreaterThan(2), 5000);
  const lines = () => written.mock.calls.map(([line]) => JSON.parse(String(line)) as object);
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toMatchObject({
    level: 'WARN',
    runId: 'run-ticket',
    traceId: '1'.repeat(32),
    code: 'upstream_unavailable',
    reason: 'Go 暂时不可用',
  });

  fakes.approvals.rejectDispatch = null;
  await vi.waitFor(async () => expect((await app.current()).status).toBe('queued'), 5000);
  await vi.waitFor(() => expect(lines()).toHaveLength(3));
  for (const line of lines().slice(1)) {
    expect(line).toMatchObject({ level: 'INFO', jobId: 'job-1', traceId: '1'.repeat(32) });
  }
  expect(JSON.stringify(lines())).not.toContain(submitted.title);
});

it('后台续办遇到意外错误时也按间隔写一行 JSON，带着追踪 ID 和调用栈', async () => {
  const written = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  cleanups.push(() => Promise.resolve(written.mockRestore()));
  const fakes = fixture();
  const app = await start(fakes);
  await app.create();
  await waitStatus(app, 'waiting_approval');
  fakes.runner.create.mockImplementation(() => {
    throw new TypeError('读不到 jobId');
  });
  // 审批接口先碰到这个错误，返回 500。后台随后按原编号续办，每 0.2 秒碰到一次。
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(500);
  const attempted = fakes.runner.create.mock.calls.length;
  await vi.waitFor(
    () => expect(fakes.runner.create.mock.calls.length).toBeGreaterThan(attempted + 2),
    5000,
  );
  const [first, ...others] = written.mock.calls.filter(([text]) => text !== 'BFF 请求处理失败');
  expect(others).toEqual([]);
  expect(first).toHaveLength(1);
  const line = JSON.parse(String(first?.[0])) as { stack: string };
  expect(line).toMatchObject({
    level: 'ERROR',
    runId: 'run-ticket',
    traceId: '1'.repeat(32),
    reason: 'TypeError: 读不到 jobId',
  });
  expect(line.stack).toContain('tasks.test.ts');
});

it('不同的失败交替出现时，错误码或原因不同就各自按间隔记日志', () => {
  vi.useFakeTimers();
  const written = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  cleanups.push(() => {
    written.mockRestore();
    vi.useRealTimers();
    return Promise.resolve();
  });
  const record: TaskRecord = {
    id: 'run-ticket',
    submission: { ...submitted, workspaceId: 'workspace-1' },
    context: identity,
    traceId: '1'.repeat(32),
    task: null,
    prefix: [],
    events: [],
    agentAfter: 0,
    callId: null,
    decision: null,
    decisionRecorded: false,
    authorized: false,
    dispatchStarted: false,
    command: null,
    retries: [],
    nextCheckAt: 0,
    misses: 0,
  };
  const log = createTaskLog();
  const failOnceEach = (target = record) => {
    log.failed(target, new AgentError(502, 'upstream_unavailable', 'Agent 连接中断', true));
    log.failed(target, new BffError(503, 'upstream_unavailable', 'Go 暂时不可用', true));
    log.failed(target, new BffError(429, 'rate_limited', '待处理任务已达上限', true));
  };
  const failures = ['Agent 连接中断', 'Go 暂时不可用', '待处理任务已达上限'];
  const reasons = () =>
    written.mock.calls.splice(0).map(([line]) => {
      const { reason } = JSON.parse(String(line)) as { reason?: string };
      return reason;
    });

  for (let round = 0; round < 10; round += 1) failOnceEach();
  expect(reasons()).toEqual(failures);
  failOnceEach({ ...record, id: 'run-other' });
  expect(reasons()).toEqual(failures);

  vi.advanceTimersByTime(29_999);
  failOnceEach();
  expect(reasons()).toEqual([]);
  vi.advanceTimersByTime(1);
  failOnceEach();
  expect(reasons()).toEqual(failures);

  log.recovered(record);
  failOnceEach();
  expect(reasons()).toEqual([undefined, ...failures]);
});

it('派发响应丢失而 Go 已完成时，取消返回冲突并读回原工单', async () => {
  const fakes = fixture();
  fakes.approvals.failNextDispatch = true;
  const app = await start(fakes);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  fakes.setJobStatus('succeeded');

  expect((await app.request(`${app.taskUrl}/cancel`, {})).status).toBe(409);
  expect(await app.current()).toMatchObject({ status: 'succeeded', ticketId: 'ticket-local' });
  expect(fakes.runner.create).toHaveBeenCalledTimes(1);
  expect(fakes.runner.get).toHaveBeenCalledTimes(1);
});

it('Go 确认历史容量已满后结束派发，永久重试错误允许换键重试', async () => {
  const exhausted = fixture();
  exhausted.approvals.rejectDispatch = new BffError(429, 'rate_limited', '历史容量已满');
  const blocked = await start(exhausted);
  expect((await blocked.create()).status).toBe(201);
  await waitStatus(blocked, 'waiting_approval');
  expect(
    (await blocked.request(`${blocked.taskUrl}/decision`, { decision: 'approve' })).status,
  ).toBe(200);
  expect(await blocked.current()).toMatchObject({
    status: 'failed',
    jobId: null,
    message: '历史容量已满',
  });
  expect(exhausted.runner.create).toHaveBeenCalledTimes(1);

  const fakes = fixture();
  const app = await start(fakes);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  fakes.setJobStatus('dead_letter');
  await waitStatus(app, 'dead_letter');
  const retry = (key: string) =>
    app.request(`${app.taskUrl}/retry`, { executionId: 'execution-1' }, identity, key);
  fakes.approvals.rejectRetry = new BffError(400, 'invalid_request', '执行请求不合法');
  expect((await retry('bad-1')).status).toBe(400);
  fakes.approvals.rejectRetry = null;
  expect((await retry('valid-2')).status).toBe(200);
  expect((await app.current()).executions).toHaveLength(2);
});

it('执行记录已被清理时结束等待，重新执行给出明确原因', async () => {
  const fakes = fixture();
  const app = await start(fakes);
  expect((await app.create()).status).toBe(201);
  await waitStatus(app, 'waiting_approval');
  expect((await app.request(`${app.taskUrl}/decision`, { decision: 'approve' })).status).toBe(200);
  await waitStatus(app, 'queued');
  fakes.runner.get.mockRejectedValue(new BffError(404, 'not_found', '任务不存在'));
  await waitStatus(app, 'failed');
  expect((await app.current()).message).toBe('执行服务已清理这项任务的记录，无法读到结果');
  const events = (await (await app.request(`${app.taskUrl}/events`)).json()) as {
    events: Stage12TaskEvent[];
  };
  expect(events.events.map(({ seq }) => seq)).toEqual(events.events.map((_, index) => index + 1));
  expect(events.events.at(-1)).toMatchObject({ status: 'failed' });

  const dead = fixture();
  const second = await start(dead);
  expect((await second.create()).status).toBe(201);
  await waitStatus(second, 'waiting_approval');
  await second.request(`${second.taskUrl}/decision`, { decision: 'approve' });
  dead.setJobStatus('dead_letter');
  await waitStatus(second, 'dead_letter');
  dead.approvals.rejectRetry = new BffError(404, 'not_found', '任务不存在');
  const retry = await second.request(
    `${second.taskUrl}/retry`,
    { executionId: 'execution-1' },
    identity,
    'retry-gone',
  );
  expect(retry.status).toBe(409);
  expect(await retry.json()).toMatchObject({
    error: { message: '执行服务已清理这项任务的记录，请新建工单计划' },
  });
  expect((await second.current()).status).toBe('dead_letter');
});

it('一个用户未结束的工单计划有上限，换工作区也不能绕过，其他用户不受影响', () => {
  const database = new DatabaseSync(':memory:');
  cleanups.push(() => Promise.resolve(database.close()));
  database.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT, subject_id TEXT);
    INSERT INTO workspaces VALUES ('own-1', 'tenant-1', 'subject-1'),
      ('own-2', 'tenant-1', 'subject-1'), ('colleague', 'tenant-1', 'subject-2');
  `);
  const tasks = new TaskStore(database);
  const reserve = (workspaceId: string, key: string, subjectId = identity.subjectId) =>
    tasks.reserve({ ...submitted, workspaceId }, { ...identity, subjectId }, key);
  for (let index = 0; index < MAX_UNFINISHED_TASKS; index++) {
    reserve(`own-${(index % 2) + 1}`, `key-${index}`);
  }
  expect(() => reserve('own-1', 'one-more')).toThrow(
    expect.objectContaining({
      status: 409,
      details: { reason: 'quota_exceeded', resource: 'tasks', limit: MAX_UNFINISHED_TASKS },
    }),
  );
  expect(reserve('own-1', 'key-0').created).toBe(false);
  expect(reserve('colleague', 'key-0', 'subject-2').created).toBe(true);
});
