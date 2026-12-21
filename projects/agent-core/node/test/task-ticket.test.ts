import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMockLlm, type MockLlmServer } from '../../../../packages/mock-llm/src/index.ts';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createHttpServer } from '../src/http/server.ts';
import { readSseData } from '../src/llm/sse.ts';
import { recoverUnfinishedRuns } from '../src/runner/recovery.ts';
import { listEventsAfter } from '../src/store/events.ts';

const plan = {
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
  scenario: 'normal',
};
const taskInput = encodePlan('task-ticket', plan);
const headers = { Authorization: 'Bearer agent-test', 'Content-Type': 'application/json' };

type Run = { id: string; status: string; output: string | null };
type Event = { seq: number; type: string; run_id: string; data: Record<string, unknown> };
type RecordedRequest = { tools: { function: { name: string } }[] };

let mock: MockLlmServer;
let app: App;
let server: Server;
let directory: string;
let url: string;

beforeAll(async () => {
  mock = await startMockLlm();
});

afterAll(async () => {
  await mock.close();
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'agent-ticket-test-'));
  await start();
});

afterEach(async () => {
  await stop();
  rmSync(directory, { recursive: true, force: true });
});

async function start(): Promise<void> {
  app = createApp(
    loadConfig({
      DB_PATH: join(directory, 'agent.sqlite'),
      API_KEYS: 'agent-test',
      LLM_BASE_URL: mock.baseUrl,
    }),
  );
  recoverUnfinishedRuns(app);
  server = createHttpServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function stop(): Promise<void> {
  app.activeRuns.abortAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  app.db.close();
}

function encodePlan(scenario: string, value: unknown): string {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `[[scenario:${scenario}]] ${encoded}`;
}

async function readRun(response: Response, status: number): Promise<Run> {
  expect(response.status).toBe(status);
  return ((await response.json()) as { run: Run }).run;
}

function create(input: string, idempotencyKey?: string): Promise<Response> {
  return fetch(`${url}/v1/runs`, {
    method: 'POST',
    headers: { ...headers, ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ input }),
  });
}

function decide(
  runId: string,
  callId: string,
  decision: 'approve' | 'reject',
  args?: unknown,
): Promise<Response> {
  return fetch(`${url}/v1/runs/${runId}/approvals/${callId}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decision, arguments: args }),
  });
}

async function waitFor(runId: string, status: string): Promise<Run> {
  let latest: Run | undefined;
  await expect
    .poll(async () => {
      latest = await readRun(await fetch(`${url}/v1/runs/${runId}`, { headers }), 200);
      return latest.status;
    })
    .toBe(status);
  return latest!;
}

async function replay(runId: string, after = 0): Promise<Event[]> {
  const response = await fetch(`${url}/v1/runs/${runId}/events?after=${after}`, { headers });
  expect(response.status).toBe(200);
  const events: Event[] = [];
  for await (const data of readSseData(response.body!)) events.push(JSON.parse(data) as Event);
  return events;
}

async function requestedToolNames(input: string): Promise<string[][]> {
  const response = await fetch(`${mock.url}/_mock/requests?contains=${encodeURIComponent(input)}`);
  const body = (await response.json()) as { requests: RecordedRequest[] };
  return body.requests.map((request) => request.tools.map((tool) => tool.function.name));
}

function waitingCall(runId: string): string {
  const waiting = listEventsAfter(app.db, runId, 0).find(
    ({ type }) => type === 'tool.approval_required',
  );
  const callId = waiting?.data.call_id;
  if (typeof callId !== 'string') throw new Error('工单计划没有记录审批调用 ID');
  expect(waiting?.data).toEqual({
    call_id: callId,
    name: 'request_ticket',
    arguments: plan,
  });
  return callId;
}

describe('工单计划', () => {
  it('拒绝无有效计划的保留标记，模型没有收到请求', async () => {
    const input = encodePlan('task-ticket', { ...plan, scenario: 'unknown' });
    expect((await create(input)).status).toBe(400);
    expect(await requestedToolNames(input)).toEqual([]);
  });

  it('重放相同计划和决定时保留运行及审批 ID，授权结果可独立续传', async () => {
    const run = await readRun(await create(taskInput, 'ticket-approval'), 201);
    const repeated = await readRun(await create(taskInput, 'ticket-approval'), 200);
    expect(repeated.id).toBe(run.id);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    expect(listEventsAfter(app.db, run.id, 0).map(({ type }) => type)).toEqual([
      'run.started',
      'tool.requested',
      'tool.approval_required',
    ]);
    expect((await decide(run.id, callId, 'approve', { ...plan, scenario: 'slow' })).status).toBe(
      400,
    );
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect((await waitFor(run.id, 'completed')).output).toContain('已获准提交');
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect((await decide(run.id, callId, 'approve', plan)).status).toBe(400);
    expect((await decide(run.id, callId, 'reject')).status).toBe(409);
    expect(await requestedToolNames(taskInput)).toEqual([['request_ticket'], []]);

    const events = await replay(run.id);
    expect(events.filter(({ type }) => type.startsWith('tool.'))).toMatchObject([
      {
        type: 'tool.requested',
        run_id: run.id,
        data: { call_id: callId, name: 'request_ticket', arguments: plan },
      },
      {
        type: 'tool.approval_required',
        data: { call_id: callId, name: 'request_ticket', arguments: plan },
      },
      {
        type: 'tool.approval_resolved',
        data: { call_id: callId, decision: 'approve', arguments: plan },
      },
      { type: 'tool.completed', data: { call_id: callId, result: { approved: true } } },
    ]);
    const decision = events.find(({ type }) => type === 'tool.approval_resolved')!;
    expect(await replay(run.id, decision.seq)).toEqual(
      events.filter(({ seq }) => seq > decision.seq),
    );
    expect(events.find(({ type }) => type === 'tool.completed')?.data).toEqual({
      call_id: callId,
      result: { approved: true },
    });
    expect(app.db.prepare('SELECT COUNT(*) AS count FROM notes').get()?.count).toBe(0);
  });

  it('重启后可拒绝同一个待审批调用，拒绝没有授权结果', async () => {
    const run = await readRun(await create(taskInput), 201);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    await stop();
    await start();
    await readRun(await decide(run.id, callId, 'reject'), 200);
    expect(await waitFor(run.id, 'completed')).toMatchObject({ output: '工单申请未获批准。' });
    const tools = (await replay(run.id)).filter(({ type }) => type.startsWith('tool.'));
    expect(tools.map(({ type }) => type)).toEqual([
      'tool.requested',
      'tool.approval_required',
      'tool.approval_resolved',
      'tool.failed',
    ]);
    expect(tools.at(-1)?.data).toMatchObject({ call_id: callId, error: { code: 'tool_rejected' } });
  });

  it('已记录批准但还没有授权结果时重启，沿用原审批补全结果', async () => {
    const run = await readRun(await create(taskInput, 'ticket-recovery'), 201);
    await waitFor(run.id, 'waiting_approval');
    const callId = waitingCall(run.id);
    app.bus.subscribe(run.id, (event) => {
      if (event.type === 'tool.approval_resolved') app.activeRuns.abort(run.id);
    });
    await readRun(await decide(run.id, callId, 'approve'), 200);
    expect(listEventsAfter(app.db, run.id, 0).at(-1)?.type).toBe('tool.approval_resolved');
    await stop();
    await start();
    const repeated = await readRun(await create(taskInput, 'ticket-recovery'), 200);
    expect(repeated.id).toBe(run.id);

    await waitFor(run.id, 'completed');
    const tools = (await replay(run.id)).filter(({ type }) => type.startsWith('tool.'));
    expect(tools.map(({ type }) => type)).toEqual([
      'tool.requested',
      'tool.approval_required',
      'tool.approval_resolved',
      'tool.completed',
    ]);
    expect(tools.at(-1)?.data).toEqual({ call_id: callId, result: { approved: true } });
  });

  it('普通输入与 G3 知识笔记保留原工具列表，知识笔记仍执行原审批', async () => {
    const ordinary = '普通对话继续使用原有工具';
    const normalRun = await readRun(await create(ordinary), 201);
    await waitFor(normalRun.id, 'completed');
    expect(await requestedToolNames(ordinary)).toEqual([['calculator', 'save_note', 'slow_task']]);

    const args = { title: '周末支持时间', content: '9 至 18 点。' };
    const input = encodePlan('knowledge-note', {
      answerId: 'ans_1',
      question: '周末几点能联系到支持？',
      tool: 'save_note',
      arguments: args,
      citations: [
        {
          sourceId: 'src_1',
          title: '值班手册',
          version: 2,
          chunkId: 'chunk_1',
          start: 0,
          end: Array.from(args.content).length,
          quote: args.content,
        },
      ],
    });
    const noteRun = await readRun(await create(input), 201);
    await waitFor(noteRun.id, 'waiting_approval');
    const required = listEventsAfter(app.db, noteRun.id, 0).at(-1);
    expect(required).toMatchObject({
      type: 'tool.approval_required',
      data: { name: 'save_note', arguments: args },
    });
    await readRun(await decide(noteRun.id, required!.data.call_id as string, 'approve'), 200);
    await waitFor(noteRun.id, 'completed');
    expect(await requestedToolNames(input)).toEqual([
      ['calculator', 'save_note', 'slow_task'],
      ['calculator', 'save_note', 'slow_task'],
    ]);
    expect(app.db.prepare('SELECT title, content FROM notes').get()).toEqual(args);
  });
});
